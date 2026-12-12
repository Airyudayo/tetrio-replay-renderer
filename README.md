# **Trdr — TETR.IO Renderer**

**Trdr (TETR.IO Renderer)** is a customizable replay-to-video renderer for TETR.IO. It converts `.ttr` and `.ttrm` replay files into high-quality `.mp4` videos using TETR.IO's native rendering and audio engines.

By utilizing the original WebGL/PixiJS and WebAudio engines, Trdr aims to preserve the authentic TETR.IO gameplay experience in rendered videos, without unnecessary replay interface elements.

---

## **Features**

- **Native Rendering** — Uses TETR.IO's original WebGL/PixiJS rendering engine.
- **Original Audio** — Uses the native WebAudio engine for authentic audio playback.
- **Clean Output** — Removes replay interface elements, including replay controls (`#replaytools`), chat, notifications, and tooltips.
- **Customizable Rendering** — Configure resolution, frame rate, graphics quality, and other rendering options.
- **Round Selection** — Render all rounds or select specific rounds to include in the output.
- **Visual Customization** — Adjust background and board opacity.
- **Custom Skins** — Supports `.ttc` configuration files or `.tpse` skin packs.
- **Countdown** — Includes an optional 3-2-1 countdown before gameplay begins.
- **Offline Rendering** — TETR.IO resources are downloaded and cached during initial setup, allowing subsequent renders to work offline.

---

## **Requirements**

- **Electron 43** — Provides the Chromium and Node.js runtime.
- **FFmpeg** — Handles video encoding and output.
- **Python 3** — Required by the rendering scripts.
- **Internet connection** — Required during the initial setup to download and cache TETR.IO resources.

---

## **Installation**

### **Windows**

1. Download the latest Windows ZIP package from [Releases](https://github.com/Airyudayo/tetrio-replay-renderer/releases).
2. Extract the downloaded archive.
3. Run `start.exe`.

### **Linux**

1. **Clone the repository:**

   ```bash
   git clone https://github.com/Airyudayo/tetrio-replay-renderer.git
   ```

2. **Navigate to the project directory:**

   ```bash
   cd tetrio-replay-renderer
   ```

3. **Make the startup script executable:**

   ```bash
   chmod +x start.sh
   ```

4. **Start the application:**

   ```bash
   ./start.sh
   ```

---

## **Usage**

1. Launch Trdr.
2. Complete the initial setup to download and cache the required TETR.IO resources.
3. Import a `.ttr` or `.ttrm` replay file.
4. Configure the rendering options.
5. Start rendering and wait for the MP4 output.

---

## **Rendering Options**

| Option | Description |
|---|---|
| Resolution | 1920×1080, 1280×720, or 2560×1440 |
| Frame Rate | 30 or 60 FPS |
| Graphics Quality | Ultra, High, Medium, Low, or Minimal |
| Round Selection | Render all rounds or select specific rounds |
| Background Opacity | Adjust background visibility (0–100%) |
| Board Opacity | Adjust board visibility (0–100%) |
| Custom Skin | Load `.ttc` configurations or `.tpse` skin packs |
| Countdown | Enable or disable the 3-2-1 countdown |

---

## **Resource Caching**

Trdr downloads the required TETR.IO web resources during the initial setup and stores them locally.

These resources are cached for subsequent use, meaning an internet connection is not required for normal rendering after the initial setup, provided the cached resources remain available.

TETR.IO resources are not bundled with the project.

---

## **Credits**

- Inspired by [ttrm2mp4](https://github.com/bulletpikachu/ttrm2mp4).
- TETR.IO for its original rendering and audio engines.

---

## **Disclaimer**

Trdr is an independent community project and is not affiliated with or endorsed by TETR.IO or its developers.

TETR.IO is a trademark of its respective owner.
