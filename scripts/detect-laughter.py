"""Add short-window YAMNet laughter judgments to the existing ASR results.

Install the CPU interpreter with:
    python -m pip install ai-edge-litert==2.4.1 numpy
Then run:
    python scripts/detect-laughter.py --model-dir .model-cache --download
"""

import argparse
import hashlib
import json
import os
import urllib.request
import wave
from pathlib import Path
from tempfile import NamedTemporaryFile

import numpy as np
from ai_edge_litert.interpreter import Interpreter


DIST = Path(__file__).resolve().parents[1] / "dist"
MODEL_URL = "https://storage.googleapis.com/mediapipe-models/audio_classifier/yamnet/float32/1/yamnet.tflite"
MODEL_SHA256 = "4d8b4a53282dc83ef04e3e7dbc4fbc98082e34e44ed798e16c3a0cdd4c584faf"
SAMPLE_RATE = 16000
WINDOW = 15600
HOP = 1920
# Laughter, baby laughter, giggle, snicker, belly laugh, chuckle/chortle.
LAUGHTER_CLASSES = (13, 14, 15, 16, 17, 18)
THRESHOLD = 0.015


def sha256(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def model_path(directory, download):
    path = directory / "yamnet.tflite"
    if path.is_file() and sha256(path) == MODEL_SHA256:
        return path
    if not download:
        raise ValueError("YAMNet weights are missing or do not match the published checksum. Use --download.")
    directory.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(dir=directory, delete=False) as handle:
        temporary = Path(handle.name)
    try:
        urllib.request.urlretrieve(MODEL_URL, temporary)
        if sha256(temporary) != MODEL_SHA256:
            raise ValueError("The downloaded YAMNet weights failed checksum verification.")
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)
    return path


def open_audio(path, expected_hash):
    if sha256(path) != expected_hash:
        raise ValueError(f"Predictions do not match the audio in {path.name}.")
    with wave.open(str(path), "rb") as recording:
        if (recording.getnchannels(), recording.getsampwidth(), recording.getframerate()) != (1, 2, SAMPLE_RATE):
            raise ValueError("Expected a 16 kHz mono 16-bit PCM WAV.")
        return np.frombuffer(recording.readframes(recording.getnframes()), dtype="<i2").astype(np.float32) / 32768.0


def detect(signals, start, end, interpreter, input_index, output_index):
    lo, hi = round(start * SAMPLE_RATE), round(end * SAMPLE_RATE)
    if not 0 <= lo < hi <= len(signals) + 1:
        raise ValueError("A labeled clip extends past the audio recording.")
    clip = signals[lo:hi]
    last_full_window = max(0, len(clip) - WINDOW)
    offsets = list(range(0, last_full_window, HOP)) + [last_full_window]
    best_score, best_offset = -1.0, 0
    for offset in offsets:
        samples = clip[offset:offset + WINDOW]
        if len(samples) < WINDOW:
            samples = np.pad(samples, (0, WINDOW - len(samples)))
        interpreter.set_tensor(input_index, samples)
        interpreter.invoke()
        scores = interpreter.get_tensor(output_index).reshape(-1)
        score = float(scores[list(LAUGHTER_CLASSES)].max())
        if score > best_score:
            best_score, best_offset = score, offset
    return {
        "score": round(best_score, 6),
        "start": round((lo + best_offset) / SAMPLE_RATE, 6),
        "end": round(min(lo + best_offset + WINDOW, hi) / SAMPLE_RATE, 6),
    }


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, value):
    with NamedTemporaryFile("w", dir=path.parent, encoding="utf-8", newline="\n", delete=False) as handle:
        json.dump(value, handle, ensure_ascii=False, indent=2)
        handle.write("\n")
        temporary = Path(handle.name)
    try:
        os.replace(temporary, path)
    finally:
        temporary.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--download", action="store_true")
    args = parser.parse_args()
    interpreter = Interpreter(model_path=str(model_path(args.model_dir, args.download)), num_threads=2)
    interpreter.allocate_tensors()
    inputs = interpreter.get_input_details()
    outputs = interpreter.get_output_details()
    if len(inputs) != 1 or tuple(inputs[0]["shape"]) != (WINDOW,) or len(outputs) != 1 or outputs[0]["shape"][-1] != 521:
        raise ValueError("Unexpected YAMNet model interface.")

    predictions_path = DIST / "predictions.json"
    paired_path = DIST / "paired-control.json"
    reference = read_json(DIST / "reference.json")
    predictions = read_json(predictions_path)
    paired = read_json(paired_path)
    mixed_signal = open_audio(DIST / reference["audio"], predictions["audioSha256"])
    clean_signal = open_audio(DIST / paired["cleanAudio"], paired["cleanAudioSha256"])
    clips = {clip["id"]: (clip["start"], clip["end"]) for clip in reference["segments"]}
    metadata = {
        "model": "YAMNet",
        "modelUrl": MODEL_URL,
        "modelSha256": MODEL_SHA256,
        "windowSeconds": WINDOW / SAMPLE_RATE,
        "hopSeconds": HOP / SAMPLE_RATE,
        "threshold": THRESHOLD,
    }

    def classify(row, signal):
        start, end = clips[row["id"]]
        detection = detect(signal, start, end, interpreter, inputs[0]["index"], outputs[0]["index"])
        row["laughter"] = detection["score"] >= THRESHOLD
        row["laughterDetection"] = detection

    mixed_rows = {row["id"]: row for row in predictions["segments"]}
    for row in mixed_rows.values():
        classify(row, mixed_signal)
        print("Mixed", row["id"], row["laughterDetection"], row["laughter"])
    for pair in paired["segments"]:
        pair["mixed"] = mixed_rows[pair["id"]]
        classify(pair["clean"], clean_signal)
        print("Clean", pair["id"], pair["clean"]["laughterDetection"], pair["clean"]["laughter"])
    predictions["laughterDetector"] = paired["laughterDetector"] = metadata
    write_json(predictions_path, predictions)
    write_json(paired_path, paired)


if __name__ == "__main__":
    main()
