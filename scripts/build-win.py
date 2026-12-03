#!/usr/bin/env python3
"""Build a standalone Windows x64 (.exe) package in dist/tetrio-replay-renderer-win32-x64/
with Electron and ffmpeg.exe bundled (zero runtime dependencies on Windows).
"""

import shutil
import subprocess
import urllib.request
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE_DIR = ROOT / ".build-cache"
DIST_DIR = ROOT / "dist"
OUT_DIR = DIST_DIR / "tetrio-replay-renderer-win32-x64"
ZIP_OUT = DIST_DIR / "tetrio-replay-renderer-win32-x64.zip"

ELECTRON_VERSION = "v43.8.13"
ELECTRON_URL = f"https://github.com/electron/electron/releases/download/{ELECTRON_VERSION}/electron-{ELECTRON_VERSION}-win32-x64.zip"
FFMPEG_URL = "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip"


def download(url: str, dest: Path) -> None:
    if dest.exists() and dest.stat().st_size > 0:
        print(f"[cache] {dest.name}")
        return
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".part")
    print(f"[download] {url}")
    # Use curl for fast, reliable GitHub redirects & progress
    subprocess.run(["curl", "-fL", "--progress-bar", "-o", str(tmp), url], check=True)
    tmp.rename(dest)


def main() -> None:
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    DIST_DIR.mkdir(parents=True, exist_ok=True)

    electron_zip = CACHE_DIR / f"electron-{ELECTRON_VERSION}-win32-x64.zip"
    ffmpeg_zip = CACHE_DIR / "ffmpeg-win64-gpl.zip"

    download(ELECTRON_URL, electron_zip)
    download(FFMPEG_URL, ffmpeg_zip)

    if OUT_DIR.exists():
        shutil.rmtree(OUT_DIR)
    OUT_DIR.mkdir(parents=True, exist_ok=True)

    print("[extract] Electron win32-x64...")
    with zipfile.ZipFile(electron_zip, "r") as zf:
        zf.extractall(OUT_DIR)

    # Rename electron.exe -> tetrio-replay-renderer.exe
    electron_exe = OUT_DIR / "electron.exe"
    target_exe = OUT_DIR / "tetrio-replay-renderer.exe"
    if electron_exe.exists():
        electron_exe.rename(target_exe)

    # Copy app source into resources/app/
    app_dir = OUT_DIR / "resources" / "app"
    app_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(ROOT / "package.json", app_dir / "package.json")
    shutil.copytree(
        ROOT / "src",
        app_dir / "src",
        ignore=shutil.ignore_patterns("__pycache__", "*.pyc", "py_engine", "preview_bridge.py"),
    )

    # Extract ffmpeg.exe into resources/bin/ffmpeg.exe
    bin_dir = OUT_DIR / "resources" / "bin"
    bin_dir.mkdir(parents=True, exist_ok=True)
    print("[extract] ffmpeg.exe...")
    with zipfile.ZipFile(ffmpeg_zip, "r") as zf:
        ffmpeg_member = next((m for m in zf.namelist() if m.endswith("/bin/ffmpeg.exe")), None)
        if not ffmpeg_member:
            raise RuntimeError("Could not find bin/ffmpeg.exe in FFmpeg archive")
        with zf.open(ffmpeg_member) as src, open(bin_dir / "ffmpeg.exe", "wb") as dst:
            shutil.copyfileobj(src, dst)

    # Create portable zip archive
    if ZIP_OUT.exists():
        ZIP_OUT.unlink()
    print(f"[zip] Creating {ZIP_OUT.name}...")
    shutil.make_archive(str(ZIP_OUT.with_suffix("")), "zip", root_dir=DIST_DIR, base_dir=OUT_DIR.name)

    print(f"\nDone! Windows build ready:")
    print(f"  EXE: {target_exe}")
    print(f"  ZIP: {ZIP_OUT}")


if __name__ == "__main__":
    main()

