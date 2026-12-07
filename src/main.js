const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { app, BrowserWindow, ipcMain, dialog, shell, net } = require('electron');
const { hasPreparedClient, prepareClient } = require('./client-cache');
const { readReplay } = require('./replay');
const { renderReplay } = require('./renderer-engine');

// Ensure WebGL & autoplay work reliably in headless/hidden render windows
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.commandLine.appendSwitch('ignore-gpu-blocklist');

function getCacheDir() {
  return path.join(app.getPath('userData'), 'tetrio-client');
}

function parseCliArgs(argv) {
  const args = argv.slice(1).filter((a) => a !== '.' && !a.startsWith('--inspect'));
  const cliIdx = args.indexOf('--cli');
  if (cliIdx === -1) return null;

  const rest = args.slice(cliIdx + 1);
  const opts = {
    input: null,
    output: null,
    width: 1920,
    height: 1080,
    fps: 60,
    crf: 18,
    rounds: '',
    appearance: '',
    graphics: 'high',
    encoder: 'auto',
    bgOpacity: 100,
    boardOpacity: 85,
    countdown: true,
    profile: true,
    header: false,
    scoreboard: true,
    splitRounds: false,
    setupOnly: false,
  };

  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === '--width') opts.width = Number(rest[++i]);
    else if (a === '--height') opts.height = Number(rest[++i]);
    else if (a === '--fps') opts.fps = Number(rest[++i]);
    else if (a === '--crf') opts.crf = Number(rest[++i]);
    else if (a === '--rounds') opts.rounds = rest[++i] || '';
    else if (a === '--appearance') opts.appearance = rest[++i] || '';
    else if (a === '--graphics') opts.graphics = rest[++i] || 'high';
    else if (a === '--encoder') opts.encoder = rest[++i] || 'auto';
    else if (a === '--bg-opacity') opts.bgOpacity = Number(rest[++i]);
    else if (a === '--board-opacity') opts.boardOpacity = Number(rest[++i]);
    else if (a === '--no-countdown') opts.countdown = false;
    else if (a === '--countdown') opts.countdown = true;
    else if (a === '--no-profile') opts.profile = false;
    else if (a === '--profile') opts.profile = true;
    else if (a === '--no-scoreboard') opts.scoreboard = false;
    else if (a === '--scoreboard') opts.scoreboard = true;
    else if (a === '--header') opts.header = true;
    else if (a === '--split-rounds') opts.splitRounds = true;
    else if (a === '--setup') opts.setupOnly = true;
    else if (a === '--help' || a === '-h') opts.help = true;
    else positional.push(a);
  }

  opts.input = positional[0] || null;
  opts.output = positional[1] || (opts.input ? opts.input.replace(/\.(ttrm?|json)$/i, '') + '.mp4' : null);
  return opts;
}

async function runCli(opts) {
  if (opts.help || (!opts.setupOnly && !opts.input)) {
    console.log(`
TETR.IO Replay Renderer (uses TETR.IO engine with replay UI removed)

Usage:
  ./render.sh <input.ttr|input.ttrm> [output.mp4] [options]
  ./render.sh --setup [sample.ttrm]

Options:
  --width <px>        Output width (default: 1920)
  --height <px>       Output height (default: 1080)
  --fps <num>         Output FPS (default: 60)
  --crf <num>         x264 CRF when using FFmpeg fallback (default: 18)
  --rounds <list>     Rounds to render, e.g. "1,3,5" or "2-4"
  --appearance <file> Optional .ttc or .tpse appearance file
  --graphics <preset> high | medium | low | minimal (default: high)
  --encoder <name>    auto | libx264 | h264_nvenc | h264_amf | h264_qsv | h264_vaapi (default: auto)
  --bg-opacity <0..100>   Background opacity percentage (default: 100)
  --board-opacity <0..100> Board opacity percentage (default: 85)
  --no-countdown      Skip 3-2-1 countdown (still shows GO!)
  --no-profile        Skip fetching & showing player profile cards
  --no-scoreboard     Hide match scoreboard overlay
  --header            Draw minimal match info header bar
  --split-rounds      Also export individual round clips
`);
    app.quit(0);
    return;
  }

  const cacheDir = getCacheDir();
  if (opts.setupOnly) {
    console.log(`Preparing TETR.IO client cache in ${cacheDir}...`);
    await prepareClient({
      cacheDir,
      replayPath: opts.input,
      onProgress: (p) => console.log(`[${Math.round((p.progress || 0) * 100)}%] ${p.stage}`),
    });
    console.log('TETR.IO client setup complete.');
    app.quit(0);
    return;
  }

  let lastLog = 0;
  const result = await renderReplay({
    replayPath: opts.input,
    outputPath: opts.output,
    cacheDir,
    width: opts.width,
    height: opts.height,
    fps: opts.fps,
    crf: opts.crf,
    roundsSpec: opts.rounds,
    appearancePath: opts.appearance,
    graphicsPreset: opts.graphics,
    encoder: opts.encoder,
    bgOpacity: opts.bgOpacity,
    boardOpacity: opts.boardOpacity,
    countdown: opts.countdown,
    showProfile: opts.profile,
    showHeader: opts.header,
    showScoreboard: opts.scoreboard,
    splitRounds: opts.splitRounds,
    onProgress: (p) => {
      const now = Date.now();
      if (now - lastLog > 400 || p.progress === 1) {
        lastLog = now;
        const pct = Math.round((p.progress || 0) * 100);
        const spd = p.speed ? ` (${p.speed.toFixed(2)}x)` : '';
        console.log(`[${pct}%] ${p.stage}${spd}`);
      }
    },
  });

  console.log(`\nSaved: ${result.outputPath} (${result.frames} frames, ${result.durationSec.toFixed(2)}s, ${result.encoderMode})`);
  if (result.roundFiles.length > 0) {
    console.log(`Round clips (${result.roundFiles.length}):`);
    for (const f of result.roundFiles) console.log(`  - ${f}`);
  }
  app.quit(0);
}

function createMainWindow() {
  const win = new BrowserWindow({
    width: 920,
    height: 760,
    minWidth: 760,
    minHeight: 640,
    backgroundColor: '#0e1015',
    title: 'TETR.IO Replay Renderer',
    webPreferences: {
      preload: path.join(__dirname, 'preload-ui.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'ui', 'index.html'));
  return win;
}

app.whenReady().then(async () => {
  const cliOpts = parseCliArgs(process.argv);
  if (cliOpts) {
    try {
      await runCli(cliOpts);
    } catch (err) {
      console.error('Error:', err.message);
      app.exit(1);
    }
    return;
  }

  const mainWin = createMainWindow();
  const cacheDir = getCacheDir();

  const sendProgress = (data) => {
    if (!mainWin.isDestroyed()) {
      mainWin.webContents.send('app:progress', data);
    }
  };

  ipcMain.handle('app:client-status', async () => ({
    ready: await hasPreparedClient(cacheDir),
    cacheDir,
  }));

  ipcMain.handle('app:setup-client', async (_ev, replayPath) => {
    await prepareClient({
      cacheDir,
      replayPath: replayPath || null,
      onProgress: sendProgress,
    });
    return { ready: true, cacheDir };
  });

  ipcMain.handle('dialog:pick-replay', async () => {
    const res = await dialog.showOpenDialog(mainWin, {
      title: 'Select TETR.IO Replay',
      filters: [{ name: 'TETR.IO Replays', extensions: ['ttr', 'ttrm', 'json'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('dialog:pick-output', async (_ev, defaultPath) => {
    const res = await dialog.showSaveDialog(mainWin, {
      title: 'Save MP4 Video',
      defaultPath: defaultPath || 'replay.mp4',
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }],
    });
    return res.canceled ? null : res.filePath;
  });

  ipcMain.handle('dialog:pick-appearance', async () => {
    const res = await dialog.showOpenDialog(mainWin, {
      title: 'Select TETR.IO Config (.ttc) or TETR.IO PLUS (.tpse)',
      filters: [{ name: 'TETR.IO Appearance', extensions: ['ttc', 'tpse'] }],
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0];
  });

  ipcMain.handle('app:inspect-replay', async (_ev, filePath) => {
    const info = await readReplay(filePath);
    return {
      path: info.path,
      filename: info.filename,
      singleplayer: info.singleplayer,
      mode: info.mode,
      players: info.players,
      roundCount: info.roundCount,
      totalFrames: info.totalFrames,
      estimatedSeconds: info.estimatedSeconds,
    };
  });

  ipcMain.handle('app:fetch-replay-by-id', async (_ev, rawInput) => {
    const raw = String(rawInput || '').trim();
    const rMatch = raw.match(/(?:^|[#/:\s])r:([a-zA-Z0-9_-]{6,32})/i) || raw.match(/\/(?:replay|r)\/([a-zA-Z0-9_-]{6,32})/i);
    const id = (rMatch ? rMatch[1] : raw.replace(/^r:/i, '')).trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(id)) {
      throw new Error('Invalid Replay ID. Example: 6e4710799417 or https://tetr.io/#r:6e4710799417');
    }

    const res = await net.fetch(`https://inoue.szy.lol/api/replay/${encodeURIComponent(id)}`, {
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      throw new Error(res.status === 404 ? `Replay "${id}" not found.` : `Failed to download replay (HTTP ${res.status}).`);
    }
    const text = await res.text();
    let parsedJson;
    try {
      parsedJson = JSON.parse(text);
    } catch {
      throw new Error('Downloaded replay is not valid JSON.');
    }
    if (!parsedJson || typeof parsedJson !== 'object' || parsedJson.success === false) {
      throw new Error(parsedJson?.error || `Replay "${id}" not found.`);
    }

    const isMulti = Array.isArray(parsedJson.replay?.rounds) || Array.isArray(parsedJson.rounds);
    const ext = isMulti ? '.ttrm' : '.ttr';
    const replaysDir = path.join(getCacheDir(), 'replays');
    await fsp.rm(replaysDir, { recursive: true, force: true }).catch(() => {});
    await fsp.mkdir(replaysDir, { recursive: true });
    const savedPath = path.join(replaysDir, `${id}${ext}`);
    await fsp.writeFile(savedPath, text, 'utf8');

    return {
      id,
      path: savedPath,
      suggestedOutputPath: path.join(app.getPath('downloads'), `${id}.mp4`),
    };
  });

  ipcMain.handle('app:preview-round', async (_ev, filePath, roundIndex) => {
    const { execFile } = require('node:child_process');
    const bridgePath = path.join(__dirname, 'preview_bridge.py');
    return new Promise((resolve, reject) => {
      execFile(
        'python3',
        [bridgePath, filePath, String(roundIndex || 0)],
        { maxBuffer: 64 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err) {
            reject(new Error(stderr?.trim() || err.message));
            return;
          }
          try {
            resolve(JSON.parse(stdout));
          } catch (parseErr) {
            reject(new Error(`Invalid preview data: ${parseErr.message}`));
          }
        }
      );
    });
  });

  let currentRenderAbort = null;

  ipcMain.handle('app:start-render', async (_ev, options) => {
    if (currentRenderAbort) {
      throw new Error('A render is already in progress.');
    }
    currentRenderAbort = new AbortController();
    try {
      return await renderReplay({
        ...options,
        cacheDir,
        signal: currentRenderAbort.signal,
        onProgress: sendProgress,
      });
    } finally {
      currentRenderAbort = null;
    }
  });

  ipcMain.handle('app:stop-render', async () => {
    if (currentRenderAbort) {
      currentRenderAbort.abort();
      return true;
    }
    return false;
  });

  ipcMain.handle('app:open-folder', async (_ev, filePath) => {
    if (filePath) shell.showItemInFolder(filePath);
  });
});

app.on('will-quit', () => {
  try {
    fs.rmSync(path.join(getCacheDir(), 'replays'), { recursive: true, force: true });
  } catch {}
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

