"""Retrieve audio from ordinary publicly accessible Bilibili video pages."""

import json
import re
import subprocess
import sys
from urllib.error import HTTPError
from urllib.parse import parse_qs, urljoin, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


MAIN_HOSTS = {"bilibili.com", "www.bilibili.com", "m.bilibili.com"}
SHORT_HOST = "b23.tv"
VIDEO_PATH = re.compile(r"/video/(BV[a-zA-Z0-9]{10}|av[0-9]{1,20})/?")
SHORT_PATH = re.compile(r"/[a-zA-Z0-9]{3,24}/?")
MAX_SECONDS = 900
MAX_BYTES = 80 * 1024 * 1024


def public_video_url(value):
    """Strip tracking parameters and preserve only a video ID and optional part."""
    if not isinstance(value, str) or any(ord(char) < 32 for char in value.strip()):
        raise ValueError("请输入完整的 B 站视频链接。")
    url = urlsplit(value.strip())
    if url.scheme not in {"http", "https"} or url.netloc.lower() not in MAIN_HOSTS | {SHORT_HOST}:
        raise ValueError("请输入 B 站视频链接（bilibili.com 或 b23.tv）。")
    if url.hostname == SHORT_HOST and SHORT_PATH.fullmatch(url.path):
        return "https://b23.tv" + url.path
    match = VIDEO_PATH.fullmatch(url.path)
    if not match or url.hostname not in MAIN_HOSTS:
        raise ValueError("请使用 B 站投稿视频的播放页链接。")
    part = parse_qs(url.query).get("p", ["1"])[0]
    if not re.fullmatch(r"[1-9][0-9]{0,3}", part):
        raise ValueError("链接里的分 P 编号无效。")
    suffix = "?p=" + part if part != "1" else ""
    return "https://www.bilibili.com/video/" + match[1] + "/" + suffix


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def resolve_video_url(url):
    url = public_video_url(url)
    opener = build_opener(NoRedirect())
    for _ in range(4):
        if urlsplit(url).hostname != SHORT_HOST:
            return url
        try:
            with opener.open(Request(url, method="GET"), timeout=12):
                break
        except HTTPError as error:
            with error:
                location = error.headers.get("Location")
                if error.code not in {301, 302, 303, 307, 308} or not location:
                    raise ValueError("短链接无法访问，请打开视频后复制播放页地址。") from error
                url = public_video_url(urljoin(url, location))
    raise ValueError("短链接未指向公开视频，请复制视频播放页地址。")


def download_audio(url, directory):
    url = resolve_video_url(url)
    command = [
        sys.executable, "-m", "yt_dlp", "--ignore-config", "--no-playlist",
        "--no-progress", "--no-warnings", "--no-cache-dir", "--socket-timeout", "15",
        "--retries", "1", "--extractor-retries", "1", "--match-filter",
        f"duration > 0 & duration <= {MAX_SECONDS} & !is_live", "--max-filesize",
        str(MAX_BYTES), "-f", "bestaudio/best", "--print", "after_move:%(title)j",
        "-o", str(directory / "source.%(ext)s"), url,
    ]
    try:
        completed = subprocess.run(command, text=True, encoding="utf-8", errors="replace",
                                   capture_output=True, timeout=150)
    except subprocess.TimeoutExpired as error:
        raise ValueError("B 站音频获取超时，请重试或上传本地文件。") from error
    files = list(directory.glob("source.*"))
    if completed.returncode != 0 or len(files) != 1 or files[0].suffix in {".part", ".ytdl"}:
        print("Bilibili download:", completed.stderr[:1200], file=sys.stderr)
        raise ValueError("无法获取这条视频的公开音轨。请检查链接、访问权限和视频时长（最多 15 分钟）。")
    lines = completed.stdout.splitlines()
    title = json.loads(lines[-1]) if lines else "B 站视频"
    return files[0], title, url
