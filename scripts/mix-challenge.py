"""Make the challenge audio with the Windows speech WAVs and CC0 laughter.

From the repository root:
    pwsh -File scripts/record-dialogue.ps1
    curl -L https://cdn.freesound.org/previews/231/231258_4053644-lq.mp3 -o .audio-work/audience.mp3
    ffmpeg -y -i .audio-work/audience.mp3 -ar 16000 -ac 1 .audio-work/audience.wav
    python scripts/mix-challenge.py
Requires NumPy and SciPy; the speech renderer needs installed Chinese OneCore voices.
"""

from pathlib import Path
import json
import math
import wave

import numpy as np
from scipy.signal import resample_poly

ROOT = Path(__file__).resolve().parents[1]
WORK = ROOT / ".audio-work"
DIST = ROOT / "dist"
RATE = 16000


def read_wave(path):
    with wave.open(str(path), "rb") as stream:
        if stream.getsampwidth() != 2:
            raise ValueError(f"Expected PCM16 in {path}")
        samples = np.frombuffer(stream.readframes(stream.getnframes()), dtype="<i2")
        audio = samples.astype(np.float64).reshape(-1, stream.getnchannels()).mean(axis=1) / 32768
        rate = stream.getframerate()
    if rate != RATE:
        gcd = math.gcd(rate, RATE)
        audio = resample_poly(audio, RATE // gcd, rate // gcd)
    return audio


def rms(audio):
    return np.sqrt((audio ** 2).mean())


def trimmed_speech(path):
    audio = read_wave(path)
    audible = np.flatnonzero(np.abs(audio) > 0.008)
    audio = audio[max(0, audible[0] - 240):audible[-1] + 321]
    return audio * (0.118 / rms(audio))


def audience_excerpt(audio, rule, speech):
    length = round(rule["length"] * RATE)
    origin = round(rule["source"] * RATE)
    sample = audio[origin:origin + length].copy()
    if len(sample) != length or rms(sample) < 0.0001:
        raise ValueError("Audience recording has no usable sound at the specified time")
    sample *= rms(speech) * rule["gain"] / rms(sample)
    for n, descending in [(min(1600, length), False), (min(3200, length), True)]:
        ramp = np.linspace(0, 1, n)
        if descending:
            sample[-n:] *= ramp[::-1]
        else:
            sample[:n] *= ramp
    return sample


def main():
    dialogue = json.loads((ROOT / "scripts/dialogue.json").read_text(encoding="utf-8"))
    audience = read_wave(WORK / "audience.wav")
    pieces, segments = [], []
    cursor = 0
    for line in dialogue:
        speech = trimmed_speech(WORK / (line["id"] + ".wav"))
        lead = 1920
        talk_end = lead + len(speech)
        mix = line.get("mix")
        end = talk_end
        if mix:
            offset = max(lead, talk_end - round(mix["fromEnd"] * RATE))
            laughter = audience_excerpt(audience, mix, speech)
            end = max(end, offset + len(laughter))
        clip = np.zeros(end + 3200)
        clip[lead:talk_end] += speech
        if mix:
            clip[offset:offset + len(laughter)] += laughter
        segment = {
            "id": line["id"], "start": cursor / RATE, "end": (cursor + len(clip)) / RATE,
            "reference": line["text"], "laughter": mix is not None,
        }
        if mix:
            segment["laughterStart"] = (cursor + offset) / RATE
            segment["laughterEnd"] = (cursor + offset + len(laughter)) / RATE
        pieces.append(clip)
        segments.append(segment)
        cursor += len(clip)

    result = np.concatenate(pieces)
    result *= 0.92 / np.max(np.abs(result))
    dest = DIST / "audio"
    dest.mkdir(parents=True, exist_ok=True)
    with wave.open(str(dest / "challenge.wav"), "wb") as stream:
        stream.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        stream.writeframes(np.rint(result * 32767).astype("<i2").tobytes())
    manifest = {
        "title": "智能闹钟",
        "provenance": "原创对口短剧《智能闹钟》。两角使用 Windows 普通话语音康康和慧慧合成，四段对白叠加了真实观众笑声。笑声来自 Soundeffects4You 的《Audience laughing》（CC0）。",
        "audio": "audio/challenge.wav", "duration": cursor / RATE,
        "sampleRate": RATE, "laughterSource": "https://freesound.org/people/Soundeffects4You/sounds/231258/",
        "segments": segments,
    }
    (DIST / "reference.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"{cursor / RATE:.2f} seconds; {len(segments)} phrases")


if __name__ == "__main__":
    main()
