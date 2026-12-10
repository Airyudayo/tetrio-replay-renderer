# TETR.IO Replay Renderer

Render TETR.IO replays (`.ttr` and `.ttrm`) to `.mp4` using **TETR.IO's native WebGL/PixiJS and WebAudio engine** for authentic TETR.IO visual and audio quality, with TETR.IO's replay tool UI (`#replaytools`, chat, notifications, tooltips) completely removed.

Inspired by [ttrm2mp4](https://github.com/bulletpikachu/ttrm2mp4), bringing TETR.IO replay rendering with native visual and audio fidelity.

## Requirements

- `electron43` (Chromium + Node.js runtime)
- `ffmpeg`
- `python3`
- Internet connection on first setup to download and cache TETR.IO's web client (subsequent renders run offline).

## Installation

### Windows
1. Download the latest **Windows ZIP** from the [Releases](https://github.com/Airyudayo/tetrio-replay-renderer/releases) page.
2. Extract the ZIP archive to your preferred directory.
3. Run `tetrio-replay-renderer.exe` to launch the application.

### Linux
1. Clone the repository:
   ```bash
   git clone https://github.com/Airyudayo/tetrio-replay-renderer.git
   cd tetrio-replay-renderer
   ```
2. Make the startup script executable:
   ```bash
   chmod +x start.sh
   ```
3. Launch the application:
   ```bash
   ./start.sh
   ```
   
## Usage

### 1. Desktop App (GUI)

**Launch the application:**

- **Windows:** Run `tetrio-replay-renderer.exe`.
- **Linux:** Run `./start.sh`.

1. Click **Setup / Update Engine** on first use to download and cache the TETR.IO client.
2. Drag and drop (or browse for) a `.ttr` or `.ttrm` replay file.
3. Configure render options:
   - **Resolution**: `1920x1080`, `1280x720`, or `2560x1440`
   - **Frame Rate**: `60 FPS` or `30 FPS`
   - **TETR.IO Graphics**: `high`, `medium`, `low`, or `minimal`
   - **Rounds**: Render all rounds or specific rounds (e.g. `1`, `1,3,5`, `2-4`)
   - **Background Opacity / Board Opacity**: Adjust transparency (`0%–100%`)
   - **Appearance**: Optional `.ttc` config or `.tpse` TETR.IO PLUS skin pack (Buggy, Not working for now)
   - **Countdown**: Toggle `3-2-1` countdown
4. Click **Render MP4** (or **Stop Render** to cancel anytime).

### 2. Command Line (CLI)

```bash
# Cache the TETR.IO client (first time)
./render.sh --setup

# Render an entire replay to MP4 (default: 1080p60)
./render.sh match.ttrm output.mp4

# Render specific rounds and export individual round clips
./render.sh match.ttrm highlights.mp4 --rounds 1,3,5 --split-rounds

# Show all CLI options
./render.sh --help
```
