"""Remove only the audience track and rerun the four matched lines.

Use the original .audio-work stems and the same environment as mix-challenge.py:
    python scripts/paired-control.py --render
Then use the same model and environment as infer.py:
    python scripts/paired-control.py --model-dir /path/to/model-cache
"""

import argparse
import json
import runpy
import wave
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
WORK = ROOT / ".audio-work"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def create_control(reference, original_path, clean_path):
    """Use the released mix's master gain; check its reconstruction sample-by-sample."""
    mixer = runpy.run_path(str(ROOT / "scripts/mix-challenge.py"))
    rate = mixer["RATE"]
    dialogue = {d["id"]: d for d in read_json(ROOT / "scripts/dialogue.json")}
    audience = mixer["read_wave"](WORK / "audience.wav")
    clean = np.zeros(round(reference["duration"] * rate), dtype=np.float64)
    mixed = np.zeros_like(clean)
    for segment in reference["segments"]:
        key = segment["id"]
        speech = mixer["trimmed_speech"](WORK / f"{key}.wav")
        start = round(segment["start"] * rate) + 1920
        end = start + len(speech)
        clean[start:end] = speech
        mixed[start:end] = speech
        if segment["laughter"]:
            offset = round(segment["laughterStart"] * rate)
            laughter = mixer["audience_excerpt"](audience, dialogue[key]["mix"], speech)
            mixed[offset:offset + len(laughter)] += laughter
    gain = 0.92 / np.max(np.abs(mixed))
    with wave.open(str(original_path), "rb") as original:
        original_pcm = original.readframes(original.getnframes())
        params = original.getparams()
    reconstructed = np.rint(mixed * gain * 32767).astype("<i2").tobytes()
    if reconstructed != original_pcm:
        raise ValueError("The input stems do not reproduce the published mixed waveform.")
    with wave.open(str(clean_path), "wb") as output:
        output.setparams(params)
        output.writeframes(np.rint(clean * gain * 32767).astype("<i2").tobytes())


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    stage = parser.add_mutually_exclusive_group(required=True)
    stage.add_argument("--render", action="store_true")
    stage.add_argument("--model-dir", type=Path)
    args = parser.parse_args()
    reference = read_json(DIST / "reference.json")
    mixed_audio = DIST / reference["audio"]
    clean_audio = DIST / "audio/paired-clean.wav"
    if args.render:
        create_control(reference, mixed_audio, clean_audio)
        print("Saved clean track; reconstructed all original PCM samples exactly.")
        return
    from infer import check_model, digest, predict

    check_model(args.model_dir, False)
    mixed_results = read_json(DIST / "predictions.json")
    if mixed_results["audioSha256"] != digest(mixed_audio):
        raise ValueError("Mixed predictions do not match the published waveform.")
    pairs = [seg for seg in reference["segments"] if seg["laughter"]]
    clean_results = predict(args.model_dir, {"segments": pairs}, clean_audio)
    for field in ("modelSha256", "runtimeVersion", "settings"):
        if clean_results[field] != mixed_results[field]:
            raise ValueError(f"Mixed and clean recognizers disagree on {field}")
    mixed = {entry["id"]: entry for entry in mixed_results["segments"]}
    clean = {entry["id"]: entry for entry in clean_results["segments"]}
    report = {
        "model": clean_results["model"],
        "modelSha256": clean_results["modelSha256"],
        "runtimeVersion": clean_results["runtimeVersion"],
        "settings": clean_results["settings"],
        "mixedAudio": reference["audio"],
        "mixedAudioSha256": mixed_results["audioSha256"],
        "cleanAudio": "audio/paired-clean.wav",
        "cleanAudioSha256": clean_results["audioSha256"],
        "segments": [{
            "id": segment["id"], "reference": segment["reference"],
            "start": segment["start"], "end": segment["end"],
            "mixed": mixed[segment["id"]], "clean": clean[segment["id"]],
        } for segment in pairs],
    }
    (DIST / "paired-control.json").write_text(
        json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    print(f"Saved {len(pairs)} matched pairs.")


if __name__ == "__main__":
    main()
