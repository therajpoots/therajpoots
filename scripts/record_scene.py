#!/usr/bin/env python3
"""Records one loop of the three.js scene in docs/ as the animated header of the profile.

GitHub cannot run JavaScript in a README, so the page renders itself frame by frame in a
headless Edge or Chrome and posts every frame back to this script; the frames become
assets/lab.webp, and one of them the still assets/lab.png.

    pip install pillow
    python scripts/record_scene.py                    # one loop: 120 frames, 1280 x 600, 20 fps
    python scripts/record_scene.py --still 3.2 out.png     # a single frame, for checking
"""

from __future__ import annotations

import argparse
import http.server
import io
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "docs"
ASSETS = ROOT / "assets"
BROWSERS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
]
TYPES = {".html": "text/html", ".js": "text/javascript", ".ttf": "font/ttf", ".json": "application/json"}


class Recorder(http.server.SimpleHTTPRequestHandler):
    frames: dict[int, bytes] = {}
    logs: list[str] = []
    done = threading.Event()

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE), **kwargs)

    def guess_type(self, path):
        return TYPES.get(Path(str(path)).suffix.lower()) or super().guess_type(path)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.path.startswith("/frame"):
            Recorder.frames[int(self.path.split("i=")[1])] = body
        elif self.path.startswith("/log"):
            Recorder.logs.append(body.decode("utf-8", "replace"))
        elif self.path.startswith("/done"):
            Recorder.done.set()
        self.send_response(204)
        self.end_headers()


def free_port() -> int:
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


def find_browser() -> str:
    for candidate in BROWSERS:
        if Path(candidate).exists():
            return candidate
    for name in ("msedge", "chrome", "google-chrome", "chromium"):
        found = shutil.which(name)
        if found:
            return found
    raise SystemExit("no Edge or Chrome found")


def stop_browser(process: subprocess.Popen, profile: Path) -> None:
    process.terminate()
    if os.name == "nt":
        # The Edge launcher hands over to child processes; end every process that uses this profile.
        script = (
            "Get-CimInstance Win32_Process | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*" + str(profile) + "*' } | "
            "ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
        )
        subprocess.run(["powershell", "-NoProfile", "-Command", script], capture_output=True)


def render(frames: int, fps: int, start: float, width: int, height: int, timeout: float, extra: str = "", page: str = "index.html") -> list[Image.Image]:
    Recorder.frames.clear()
    Recorder.logs.clear()
    Recorder.done.clear()
    port = free_port()
    server = http.server.ThreadingHTTPServer(("127.0.0.1", port), Recorder)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    profile = Path(tempfile.mkdtemp(prefix="scene-recorder-"))
    url = f"http://127.0.0.1:{port}/{page}?record=1&frames={frames}&fps={fps}&start={start}&w={width}&h={height}{extra}"
    process = subprocess.Popen(
        [
            find_browser(),
            "--headless=new",
            "--no-first-run",
            "--no-default-browser-check",
            "--hide-scrollbars",
            "--mute-audio",
            "--ignore-gpu-blocklist",
            "--enable-unsafe-swiftshader",
            "--force-device-scale-factor=1",
            f"--window-size={width},{height}",
            f"--user-data-dir={profile}",
            *(["--enable-logging=stderr", "--v=0"] if os.environ.get("SCENE_BROWSER_LOG") else []),
            url,
        ],
        stdout=subprocess.DEVNULL,
        stderr=open(os.environ["SCENE_BROWSER_LOG"], "w") if os.environ.get("SCENE_BROWSER_LOG") else subprocess.DEVNULL,
    )
    try:
        deadline = time.time() + timeout
        while not Recorder.done.wait(1.0):
            if Recorder.logs:
                raise SystemExit("the page failed:\n" + "\n".join(Recorder.logs))
            if time.time() > deadline:
                raise SystemExit(f"timed out with {len(Recorder.frames)} of {frames} frames")
    finally:
        stop_browser(process, profile)
        server.shutdown()
        shutil.rmtree(profile, ignore_errors=True)
    return [Image.open(io.BytesIO(Recorder.frames[index])).convert("RGB") for index in range(frames)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--frames", type=int, default=120)
    parser.add_argument("--fps", type=int, default=20)
    parser.add_argument("--width", type=int, default=1280)
    parser.add_argument("--height", type=int, default=600)
    parser.add_argument("--quality", type=int, default=80)
    parser.add_argument("--poster", type=int, default=64, help="frame saved as the still image")
    parser.add_argument("--method", type=int, default=4, help="WebP effort, 0 to 6")
    parser.add_argument("--still", nargs=2, metavar=("SECONDS", "PNG"), help="render one frame and stop")
    parser.add_argument("--extra", default="", help="more query parameters for the page, e.g. &cam=...")
    parser.add_argument("--page", default="index.html", help="the page in docs/ to film")
    args = parser.parse_args()

    if args.still:
        seconds, path = float(args.still[0]), Path(args.still[1])
        image = render(1, args.fps, seconds, args.width, args.height, 120, args.extra, args.page)[0]
        image.save(path)
        print(f"saved {path}")
        return

    began = time.time()
    frames = render(args.frames, args.fps, 0.0, args.width, args.height, 600, args.extra)
    rendered = time.time() - began
    ASSETS.mkdir(exist_ok=True)
    frames[args.poster % len(frames)].save(ASSETS / "lab.png", optimize=True)
    output = ASSETS / "lab.webp"
    frames[0].save(
        output,
        save_all=True,
        append_images=frames[1:],
        duration=round(1000 / args.fps),
        loop=0,
        quality=args.quality,
        method=args.method,
    )
    print(
        f"rendered {len(frames)} frames in {rendered:.0f} s; "
        f"{output.name} {output.stat().st_size / 1e6:.2f} MB, lab.png {(ASSETS / 'lab.png').stat().st_size / 1e3:.0f} kB"
    )


if __name__ == "__main__":
    sys.exit(main())
