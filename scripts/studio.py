"""Serve the listening challenge and live transcription from a local browser."""

import argparse
import json
import os
import re
import runpy
import shutil
import subprocess
import threading
import time
import uuid
import wave
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from tempfile import TemporaryDirectory
from urllib.parse import urlsplit

import imageio_ffmpeg
import numpy as np

from bilibili import MAX_BYTES, MAX_SECONDS, download_audio, public_video_url
from infer import check_model, create_recognizer, recognize


ROOT = Path(__file__).resolve().parents[1]
RATE = 16000
JOB_PATH = re.compile(r"/api/jobs/([a-f0-9]{32})(/audio)?")
JOB_LIFETIME = 60 * 60


def decode_audio(source, output):
    try:
        result = subprocess.run([
            imageio_ffmpeg.get_ffmpeg_exe(), "-hide_banner", "-v", "error", "-nostdin",
            "-protocol_whitelist", "file,pipe", "-format_whitelist",
            "aac,avi,flac,matroska,webm,mov,mp4,m4a,mj2,3gp,3g2,mp3,mpeg,mpegts,ogg,wav",
            "-i", str(source), "-vn", "-sn",
            "-map", "0:a:0", "-t", str(MAX_SECONDS + 1), "-ac", "1", "-ar", str(RATE),
            "-codec:a", "pcm_s16le", str(output),
        ], capture_output=True, timeout=120)
    except subprocess.TimeoutExpired as error:
        raise ValueError("音频提取超时。") from error
    if result.returncode != 0 or not output.is_file():
        raise ValueError("未找到可读取的音轨，请检查链接或文件格式。")
    with wave.open(str(output), "rb") as recording:
        frames = recording.getnframes()
        if not frames or frames > MAX_SECONDS * RATE:
            raise ValueError("音频须有声音轨道且不超过 15 分钟。")
        return np.frombuffer(recording.readframes(frames), dtype="<i2").astype(np.float32) / 32768.0


def spans(signal):
    """Keep roughly 10-second chunks with cuts near their quietest boundaries."""
    cursor = 0
    target = 10 * RATE
    step = RATE // 10
    while len(signal) - cursor > target + 2 * RATE:
        candidates = range(cursor + target - 2 * RATE, cursor + target + 2 * RATE, step)
        end = min(candidates, key=lambda offset: np.mean(signal[offset - step//2:offset + step//2] ** 2))
        yield cursor, end
        cursor = end
    if cursor < len(signal):
        yield cursor, len(signal)


def laughter_windows(signal, detector_spec, model, input_index, output_index, report):
    window, hop = detector_spec["WINDOW"], detector_spec["HOP"]
    columns, threshold = list(detector_spec["LAUGHTER_CLASSES"]), detector_spec["THRESHOLD"]
    last = max(0, len(signal) - window)
    hits = []
    for index in range(0, last + hop, hop):
        offset = min(index, last)
        if index % (hop * 200) == 0:
            report("检测笑声", min(98, 72 + round(offset / max(1, last) * 26)))
        samples = signal[offset:offset + window]
        if len(samples) < window:
            samples = np.pad(samples, (0, window - len(samples)))
        model.set_tensor(input_index, samples)
        model.invoke()
        score = float(model.get_tensor(output_index).reshape(-1)[columns].max())
        if score < threshold:
            continue
        end = min(offset + window, len(signal))
        if hits and offset < hits[-1]["end"]:
            hits[-1]["end"] = end
            hits[-1]["score"] = max(hits[-1]["score"], score)
        else:
            hits.append({"start": offset, "end": end, "score": score})
    return [
        {"start": round(hit["start"] / RATE, 3), "end": round(hit["end"] / RATE, 3), "score": round(hit["score"], 4)}
        for hit in hits
    ]


class Studio:
    def __init__(self, model_dir, job_dir):
        # The Windows ONNX runtime can open a relative path even when the
        # checkout itself has Chinese characters in its absolute path.
        self.model_dir = Path(os.path.relpath(model_dir)) if model_dir.is_relative_to(Path.cwd()) else model_dir
        self.job_dir = job_dir
        self.jobs = {}
        self.lock = threading.Lock()
        self.speech = None
        self.detector = None

    def reserve(self):
        with self.lock:
            for key, job in list(self.jobs.items()):
                if job.get("expires", time.monotonic() + 1) < time.monotonic():
                    shutil.rmtree(self.job_dir / key)
                    del self.jobs[key]
            if any(job["state"] == "working" for job in self.jobs.values()):
                return None
            key = uuid.uuid4().hex
            (self.job_dir / key).mkdir()
            self.jobs[key] = {"state": "working", "stage": "接收输入", "progress": 0}
            return key

    def update(self, key, **fields):
        with self.lock:
            self.jobs[key].update(fields)

    def read(self, key):
        with self.lock:
            row = self.jobs.get(key)
            return row.copy() if row else None

    def run(self, key, url, title):
        directory = self.job_dir / key

        def report(stage, progress):
            self.update(key, stage=stage, progress=progress)

        try:
            source_url = None
            if url:
                report("获取 B 站音轨", 5)
                source, title, source_url = download_audio(url, directory)
            else:
                source = directory / "upload"
            report("提取音频", 15)
            signal = decode_audio(source, directory / "audio.wav")
            source.unlink()
            report("载入识别模型", 22)
            if self.speech is None:
                check_model(self.model_dir, True)
                self.speech = create_recognizer(self.model_dir)
            if self.detector is None:
                spec = runpy.run_path(str(ROOT / "scripts/detect-laughter.py"))
                weights = spec["model_path"](self.model_dir, True).read_bytes()
                model = spec["Interpreter"](model_content=weights, num_threads=2)
                model.allocate_tensors()
                self.detector = (spec, model, model.get_input_details()[0]["index"], model.get_output_details()[0]["index"])
            text = []
            for start, end in spans(signal):
                report("转写台词", 25 + round(end / len(signal) * 45))
                prediction = recognize(self.speech, signal[start:end], RATE)
                if prediction.text.strip():
                    text.append({"start": round(start / RATE, 3), "end": round(end / RATE, 3), "text": prediction.text.strip()})
            laughter = laughter_windows(signal, *self.detector, report)
            self.update(key, state="done", stage="完成", progress=100, expires=time.monotonic() + JOB_LIFETIME, result={
                "title": title, "sourceUrl": source_url, "duration": round(len(signal) / RATE, 3),
                "segments": text, "laughter": laughter, "audio": f"/api/jobs/{key}/audio",
            })
        except Exception as error:
            print("Transcription failed:", repr(error), flush=True)
            self.update(
                key, state="error", stage="处理失败", expires=time.monotonic() + JOB_LIFETIME,
                message=str(error) if isinstance(error, ValueError) else "处理失败。请检查网络连接和模型下载后重试。",
            )


class Handler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def __init__(self, *args, studio, port, **kwargs):
        self.studio = studio
        self.port = port
        super().__init__(*args, directory=str(ROOT / "dist"), **kwargs)

    def json_response(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed_host(self):
        return self.headers.get("Host", "").lower() in {f"127.0.0.1:{self.port}", f"localhost:{self.port}"}

    def do_GET(self):
        if not self.allowed_host():
            self.json_response(403, {"message": "请从本机地址访问。"})
            return
        path = urlsplit(self.path).path
        if path == "/api/status":
            self.json_response(200, {"studio": True, "maxBytes": MAX_BYTES})
            return
        if match := JOB_PATH.fullmatch(path):
            key, wants_audio = match.groups()
            row = self.studio.read(key)
            if not row or (wants_audio and row["state"] != "done"):
                self.json_response(404, {"message": "记录不存在或已过期。"})
            elif wants_audio:
                self.send_audio(self.studio.job_dir / key / "audio.wav")
            else:
                self.json_response(200, row)
            return
        super().do_GET()

    def send_audio(self, path):
        size = path.stat().st_size
        start, end = 0, size - 1
        header = self.headers.get("Range")
        if header:
            match = re.fullmatch(r"bytes=([0-9]+)-([0-9]*)", header)
            if match:
                start = int(match[1])
                end = min(size - 1, int(match[2])) if match[2] else size - 1
            if not match or not 0 <= start <= end:
                self.send_response(416)
                self.send_header("Content-Range", f"bytes */{size}")
                self.end_headers()
                return
        try:
            with path.open("rb") as source:
                self.send_response(206 if header else 200)
                self.send_header("Content-Type", "audio/wav")
                self.send_header("Content-Length", str(end - start + 1))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "no-store")
                if header:
                    self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
                self.end_headers()
                source.seek(start)
                length = end - start + 1
                while length:
                    data = source.read(min(length, 65536))
                    if not data:
                        return
                    self.wfile.write(data)
                    length -= len(data)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_POST(self):
        host = self.headers.get("Host", "")
        if not self.allowed_host() or self.headers.get("Origin") not in {None, f"http://{host}"}:
            self.json_response(403, {"message": "请从本机工作台提交。"})
            return
        if urlsplit(self.path).path != "/api/jobs":
            self.json_response(404, {"message": "接口不存在。"})
            return
        content_type = self.headers.get_content_type()
        if content_type not in {"application/json", "application/octet-stream"}:
            self.json_response(415, {"message": "请选择 B 站链接或本地音视频。"})
            return
        upload = content_type == "application/octet-stream"
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if not 0 < length <= (MAX_BYTES if upload else 8192):
                raise ValueError("文件超过 80 MB 或输入为空。")
            url = None if upload else public_video_url(json.loads(self.rfile.read(length)).get("url"))
        except (ValueError, AttributeError, UnicodeError) as error:
            self.json_response(400, {"message": str(error)})
            return
        key = self.studio.reserve()
        if key is None:
            self.json_response(409, {"message": "已有一项转写正在进行。请稍后重试。"})
            return
        title = "B 站视频"
        if upload:
            try:
                with (self.studio.job_dir / key / "upload").open("wb") as target:
                    remaining = length
                    while remaining:
                        chunk = self.rfile.read(min(remaining, 65536))
                        if not chunk:
                            raise ValueError("文件传输中断。")
                        target.write(chunk)
                        remaining -= len(chunk)
            except (ValueError, OSError) as error:
                self.studio.update(key, state="error", expires=time.monotonic())
                self.json_response(400, {"message": str(error)})
                return
            title = "本地音视频"
        threading.Thread(target=self.studio.run, args=(key, url, title), daemon=True).start()
        self.json_response(202, {"job": key})


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--model-dir", type=Path, default=ROOT / ".model-cache")
    parser.add_argument("--open", action="store_true", help="Open the local studio in your default browser.")
    args = parser.parse_args()
    with TemporaryDirectory(prefix="xiangsheng-studio-") as jobs:
        studio = Studio(args.model_dir.resolve(), Path(jobs))
        handler = partial(Handler, studio=studio, port=args.port)
        with ThreadingHTTPServer(("127.0.0.1", args.port), handler) as server:
            url = f"http://127.0.0.1:{args.port}/studio.html"
            print(f"打开 {url}，按 Ctrl+C 退出。", flush=True)
            if args.open:
                import webbrowser
                webbrowser.open(url)
            server.daemon_threads = True
            try:
                server.serve_forever()
            except KeyboardInterrupt:
                pass


if __name__ == "__main__":
    main()
