"""Build the subtitle-free classroom video with Pillow, NumPy and FFmpeg.

Pass the FFmpeg binary as the first argument when it is outside your PATH.
On Windows an FFmpeg build with Media Foundation H.264 is sufficient.
"""

import json
import math
from pathlib import Path
import platform
import subprocess
import sys
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
W, H, FPS = 960, 540, 15
PAPER, INK, RED, MUTED = "#f7f5ef", "#272923", "#a92b25", "#66655e"


def font(size, bold=False):
    candidates = [
        Path("C:/Windows/Fonts") / ("msyhbd.ttc" if bold else "msyh.ttc"),
        Path("/usr/share/fonts/opentype/noto") / ("NotoSansCJK-Bold.ttc" if bold else "NotoSansCJK-Regular.ttc"),
    ]
    return ImageFont.truetype(str(next(path for path in candidates if path.exists())), size)


def main():
    ffmpeg = sys.argv[1] if len(sys.argv) > 1 else "ffmpeg"
    manifest = json.loads((DIST / "reference.json").read_text(encoding="utf-8"))
    audio_path = DIST / manifest["audio"]
    with wave.open(str(audio_path), "rb") as stream:
        rate = stream.getframerate()
        samples = np.frombuffer(stream.readframes(stream.getnframes()), dtype="<i2").astype(float)
    duration = len(samples) / rate
    backdrop = Image.new("RGB", (W, H), PAPER)
    layer = ImageDraw.Draw(backdrop)
    text, tiny, title, marker, note = font(26), font(19), font(80, True), font(32, True), font(23)
    layer.rectangle((0, 0, 16, H), fill=RED)
    layer.text((68, 43), "听觉实验室  /  相声听力挑战", font=text, fill=RED)
    layer.text((64, 100), "智能闹钟", font=title, fill=INK)
    layer.text((68, 219), "听到观众笑声时，记下当前片段。", font=note, fill=MUTED)
    layer.rounded_rectangle((68, 292, 891, 452), radius=17, fill=INK)
    # Draw each bin from the actual mix. No visual indicator identifies laughs.
    peak = np.percentile(abs(samples), 97)
    bars = [np.sqrt(np.mean(chunk ** 2)) / peak for chunk in np.array_split(samples, 132)]
    for i, value in enumerate(bars):
        x, half = 91 + i * 5.92, min(46, max(1.5, value * 64))
        layer.rounded_rectangle((x, 374 - half, x + 3, 374 + half), radius=1, fill="#747871")
    layer.text((68, 474), "原创双人对白  ·  无字幕演示版", font=tiny, fill=MUTED)
    output = DIST / "media" / "challenge.mp4"
    output.parent.mkdir(exist_ok=True)
    codec = "h264_mf" if platform.system() == "Windows" else "libx264"
    pixfmt = "nv12" if codec == "h264_mf" else "yuv420p"
    cmd = [ffmpeg, "-y", "-hide_banner", "-loglevel", "error", "-f", "rawvideo",
           "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "pipe:0",
           "-i", str(audio_path), "-c:v", codec, "-pix_fmt", pixfmt, "-b:v", "400k",
           "-c:a", "aac", "-b:a", "96k", "-movflags", "+faststart", "-shortest", str(output)]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as process:
        for frame_idx in range(math.ceil(duration * FPS)):
            sec = frame_idx / FPS
            image = backdrop.copy()
            draw = ImageDraw.Draw(image)
            seg_no = next(i for i, s in enumerate(manifest["segments"], 1) if sec < s["end"])
            draw.text((875, 126), f"片段 {seg_no} / 8", font=marker, fill=RED, anchor="rt")
            x = round(90 + (776 * sec / duration))
            draw.line((x, 316, x, 432), fill="#ff9c81", width=3)
            draw.text((889, 474), f"00:{int(sec):02d}  /  00:{int(duration):02d}", font=tiny, fill=INK, anchor="rt")
            process.stdin.write(image.tobytes())
        process.stdin.close()
        if process.wait() != 0:
            raise RuntimeError("FFmpeg could not encode the video")
    print(output.name, output.stat().st_size)


if __name__ == "__main__":
    main()
