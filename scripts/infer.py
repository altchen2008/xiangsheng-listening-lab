"""Recompute the published challenge results with the CPU SenseVoice-Small model.

python -m pip install sherpa-onnx==1.12.40 numpy
python scripts/infer.py --model-dir /path/to/model-cache --download

The cache lives outside the published directory. Reusing a verified cache also
works offline, without --download. No reference text or laughter labels are
passed to the recognizer.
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
import sherpa_onnx


PROJECT = Path(__file__).resolve().parents[1]
MODEL_URL = (
    "https://modelscope.cn/models/WEAAEW/"
    "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17/resolve/master/"
)
DIGESTS = {
    "model.int8.onnx": "c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51",
    "tokens.txt": "f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc",
}


def digest(path):
    with path.open("rb") as handle:
        return hashlib.file_digest(handle, "sha256").hexdigest()


def check_model(directory, download):
    directory.mkdir(exist_ok=True, parents=True)
    for name, expected in DIGESTS.items():
        target = directory / name
        if target.is_file() and digest(target) == expected:
            continue
        if not download:
            raise ValueError(f"Missing or mismatched {target}. Use --download to fetch it.")
        with NamedTemporaryFile(dir=directory, delete=False) as handle:
            temporary = Path(handle.name)
        try:
            urllib.request.urlretrieve(MODEL_URL + name, temporary)
            if digest(temporary) != expected:
                raise ValueError(f"Checksum mismatch for {name}")
            os.replace(temporary, target)
        finally:
            temporary.unlink(missing_ok=True)


def create_recognizer(directory):
    return sherpa_onnx.OfflineRecognizer.from_sense_voice(
        model=str(directory / "model.int8.onnx"),
        tokens=str(directory / "tokens.txt"),
        num_threads=2,
        use_itn=True,
        language="zh",
        provider="cpu",
        debug=False,
    )


def recognize(recognizer, samples, rate):
    stream = recognizer.create_stream()
    stream.accept_waveform(rate, samples)
    recognizer.decode_stream(stream)
    return stream.result


def predict(directory, reference, audio):
    recognizer = create_recognizer(directory)
    rows = []
    with wave.open(str(audio), "rb") as recording:
        if recording.getnchannels() != 1 or recording.getsampwidth() != 2:
            raise ValueError("Expected a mono 16-bit PCM WAV")
        rate = recording.getframerate()
        total = recording.getnframes()
        for segment in reference["segments"]:
            start = round(float(segment["start"]) * rate)
            end = round(float(segment["end"]) * rate)
            if not 0 <= start < end <= total + 1:
                raise ValueError(f"Invalid audio range for segment {segment['id']}")
            recording.setpos(start)
            frames = recording.readframes(min(total, end) - start)
            signal = np.frombuffer(frames, dtype="<i2").astype(np.float32) / 32768.0
            result = recognize(recognizer, signal, rate)
            rows.append({
                "id": str(segment["id"]),
                "text": result.text,
                "laughter": result.event == "<|Laughter|>",
                "event": result.event,
                "emotion": result.emotion,
                "language": result.lang,
                "raw": result.lang + result.emotion + result.event + result.text,
            })
    return {
        "model": "SenseVoice-Small",
        "source": "sherpa-onnx CPU · INT8 · 2024-07-17",
        "modelUrl": "https://www.modelscope.cn/models/iic/SenseVoiceSmall",
        "runtimeVersion": sherpa_onnx.__version__,
        "modelSha256": DIGESTS["model.int8.onnx"],
        "audioSha256": digest(audio),
        "settings": {"language": "zh", "use_itn": True, "num_threads": 2},
        "segments": rows,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", required=True, type=Path)
    parser.add_argument("--download", action="store_true")
    parser.add_argument("--audio", type=Path, default=PROJECT / "dist/audio/challenge.wav")
    parser.add_argument("--reference", type=Path, default=PROJECT / "dist/reference.json")
    parser.add_argument("--output", type=Path, default=PROJECT / "dist/predictions.json")
    args = parser.parse_args()
    check_model(args.model_dir, args.download)
    reference = json.loads(args.reference.read_text(encoding="utf-8-sig"))
    predictions = predict(args.model_dir, reference, args.audio)
    output = json.dumps(predictions, ensure_ascii=False, indent=2) + "\n"
    with NamedTemporaryFile("w", dir=args.output.parent, encoding="utf-8", delete=False) as handle:
        handle.write(output)
        temporary = Path(handle.name)
    try:
        os.replace(temporary, args.output)
    finally:
        temporary.unlink(missing_ok=True)
    print(f"Saved {len(predictions['segments'])} segment predictions")


if __name__ == "__main__":
    main()
