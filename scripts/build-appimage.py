#!/usr/bin/env python3
"""Build a standalone Linux x86_64 .AppImage in dist/
with Electron and static ffmpeg bundled (zero runtime dependencies).
"""

import json
import os
import shutil
import stat
import struct
import subprocess
import tarfile
import zipfile
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".build-cache"
DIST_DIR = ROOT / "dist"
APPDIR = DIST_DIR / "AppDir"

PKG = json.loads((ROOT / "package.json").read_text(encoding="utf-8"))
VERSION = PKG.get("version", "1.0.0")
APPIMAGE_OUT = DIST_DIR / f"tetrio-replay-renderer-{VERSION}-x86_64.AppImage"

ELECTRON_VERSION = "v43.8.13"
ELECTRON_URL = f"https://github.com/electron/electron/releases/download/{ELECTRON_VERSION}/electron-{ELECTRON_VERSION}-linux-x64.zip"
FFMPEG_URL = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-linux64-gpl.tar.xz"
APPIMAGETOOL_URL = "https://github.com/AppImage/appimagetool/releases/download/continuous/appimagetool-x86_64.AppImage"


def download(url: str, dest: Path, executable: bool = False) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        print(f"[cache] {dest.name}")
    else:
        dest.parent.mkdir(parents=True, exist_ok=True)
        tmp = dest.with_suffix(".part")
        print(f"[download] {url}")
        subprocess.run(["curl", "-fL", "--progress-bar", "-o", str(tmp), url], check=True)
        tmp.rename(dest)
    if executable:
        dest.chmod(dest.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)


def write_png_icon(dest: Path, size: int = 256) -> None:
    """Generate a crisp 256x256 RGBA PNG icon without external dependencies."""
    raw = bytearray()
    for y in range(size):
        raw.append(0)  # filter type 0
        for x in range(size):
            # Rounded dark square with orange/pink tetromino-inspired accent
            nx = (x - size / 2) / (size / 2)
            ny = (y - size / 2) / (size / 2)
            in_box = abs(nx) < 0.88 and abs(ny) < 0.88
            if not in_box:
                raw.extend((0, 0, 0, 0))
                continue
            # T-tetromino silhouette in center
            gx = (x - size * 0.2) / (size * 0.6)
            gy = (y - size * 0.25) / (size * 0.5)
            in_t = (
                (0.0 <= gx <= 1.0 and 0.45 <= gy <= 0.85)
                or (0.33 <= gx <= 0.67 and 0.05 <= gy <= 0.50)
            )
            if in_t:
                t = x / size
                r = int(255)
                g = int(138 * (1 - t) + 61 * t)
                b = int(0 * (1 - t) + 113 * t)
                raw.extend((r, g, b, 255))
            else:
                raw.extend((18, 22, 32, 255))

    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", size, size, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    dest.write_bytes(png)


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    electron_zip = CACHE_DIR / f"electron-{ELECTRON_VERSION}-linux-x64.zip"
    ffmpeg_tar = CACHE_DIR / "ffmpeg-linux64-gpl.tar.xz"
    appimagetool = CACHE_DIR / "appimagetool-x86_64.AppImage"

    download(ELECTRON_URL, electron_zip)
    download(FFMPEG_URL, ffmpeg_tar)
    download(APPIMAGETOOL_URL, appimagetool, executable=True)

    if APPDIR.exists():
        shutil.rmtree(APPDIR)
    lib_dir = APPDIR / "usr" / "lib" / "tetrio-replay-renderer"
    lib_dir.mkdir(parents=True, exist_ok=True)

    print("[extract] Electron linux-x64...")
    subprocess.run(["unzip", "-q", str(electron_zip), "-d", str(lib_dir)], check=True)

    electron_bin = lib_dir / "electron"
    target_bin = lib_dir / "tetrio-replay-renderer"
    if electron_bin.exists():
        electron_bin.rename(target_bin)
    target_bin.chmod(target_bin.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    # Copy app source into resources/app/
    app_dir = lib_dir / "resources" / "app"
    app_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "package.json", app_dir / "package.json")
    shutil.copytree(
        ROOT / "src",
        app_dir / "src",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "py_engine", "preview_bridge.py"),
    )

    # Extract static ffmpeg into resources/bin/ffmpeg
    bin_dir = lib_dir / "resources" / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    print("[extract] ffmpeg (linux64)...")
    with tarfile.open(ffmpeg_tar, "r:xz") as tf:
        ffmpeg_member = next((m for m in tf.getmembers() if m.name.endswith("/bin/ffmpeg")), None)
        if not ffmpeg_member:
            raise RuntimeError("Could not find bin/ffmpeg in FFmpeg archive")
        src_f = tf.extractfile(ffmpeg_member)
        assert src_f is not None
        ffmpeg_dest = bin_dir / "ffmpeg"
        with open(ffmpeg_dest, "wb") as dst_f:
            shutil.copyfileobj(src_f, dst_f)
        ffmpeg_dest.chmod(ffmpeg_dest.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    # Create AppRun, .desktop, and icon
    apprun = APPDIR / "AppRun"
    apprun.write_text(
        """#!/usr/bin/env bash
set -euo pipefail
HERE="$(dirname "$(readlink -f "$0")")"
unset ELECTRON_RUN_AS_NODE
exec "$HERE/usr/lib/tetrio-replay-renderer/tetrio-replay-renderer" --no-sandbox "$@"
""",
        encoding="utf-8",
    )
    apprun.chmod(apprun.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)

    desktop = APPDIR / "tetrio-replay-renderer.desktop"
    desktop.write_text(
        """[Desktop Entry]
Type=Application
Name=TETR.IO Replay Renderer
Comment=Render TETR.IO replays (.ttr, .ttrm) to MP4 using TETR.IO's native engine
Exec=tetrio-replay-renderer
Icon=tetrio-replay-renderer
Categories=AudioVideo;Video;Utility;
Terminal=false
""",
        encoding="utf-8",
    )

    write_png_icon(APPDIR / "tetrio-replay-renderer.png", 256)

    if APPIMAGE_OUT.exists():
        APPIMAGE_OUT.unlink()

    print(f"[pack] Building {APPIMAGE_OUT.name}...")
    env = os.environ.copy()
    env["ARCH"] = "x86_64"
    env["APPIMAGE_EXTRACT_AND_RUN"] = "1"
    subprocess.run(
        [str(appimagetool), "--appimage-extract-and-run", str(APPDIR), str(APPIMAGE_OUT)],
        env=env,
        check=True,
    )
    APPIMAGE_OUT.chmod(APPIMAGE_OUT.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    shutil.rmtree(APPDIR, ignore_errors=True)

    print(f"\nDone! Linux AppImage ready:\n  {APPIMAGE_OUT}")


if __name__ == "__main__":
    main()

