const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { BrowserWindow, session, ipcMain } = require('electron');
const { installOfflineClientProtocol, hasPreparedClient, prepareClient } = require('./client-cache');
const { HIDE_REPLAY_UI_CSS } = require('./client-patcher');
const { readReplay, readAppearanceFile, parseRoundSelection } = require('./replay');

const RANK_COLORS = {
  'x+': '#a855f7',
  x: '#c084fc',
  u: '#fb923c',
  ss: '#facc15',
  's+': '#fde047',
  s: '#eab308',
  's-': '#ca8a04',
  'a+': '#4ade80',
  a: '#22c55e',
  'a-': '#16a34a',
  'b+': '#60a5fa',
  b: '#3b82f6',
  'b-': '#2563eb',
  'c+': '#c084fc',
  c: '#a855f7',
  'c-': '#9333ea',
  'd+': '#9ca3af',
  d: '#6b7280',
};

async function fetchPlayerProfiles(players) {
  if (!Array.isArray(players) || players.length === 0) return [];
  const headers = { 'User-Agent': 'tetrio-replay-renderer/0.2.0' };
  const results = await Promise.all(
    players.slice(0, 2).map(async (rawName) => {
      const name = String(rawName || '').trim();
      if (!name || name.toLowerCase() === 'player' || name.toLowerCase() === 'offline-replay') {
        return null;
      }
      const slug = encodeURIComponent(name.toLowerCase());
      try {
        const [uRes, lRes] = await Promise.all([
          fetch(`https://ch.tetr.io/api/users/${slug}`, { headers, signal: AbortSignal.timeout(3500) }),
          fetch(`https://ch.tetr.io/api/users/${slug}/summaries/league`, { headers, signal: AbortSignal.timeout(3500) }),
        ]);
        if (!uRes.ok) return null;
        const uJson = await uRes.json();
        if (!uJson?.success || !uJson.data) return null;
        const u = uJson.data;
        let league = null;
        if (lRes.ok) {
          const lJson = await lRes.json().catch(() => null);
          if (lJson?.success && lJson.data) league = lJson.data;
        }
        let avatarDataUrl = null;
        if (u._id && u.avatar_revision) {
          try {
            const avRes = await fetch(`https://tetr.io/user-content/avatars/${u._id}.jpg?rv=${u.avatar_revision}`, {
              headers,
              signal: AbortSignal.timeout(3000),
            });
            if (avRes.ok) {
              const buf = Buffer.from(await avRes.arrayBuffer());
              const mime = avRes.headers.get('content-type') || 'image/jpeg';
              avatarDataUrl = `data:${mime};base64,${buf.toString('base64')}`;
            }
          } catch {}
        }
        const rank = league?.rank && league.rank !== 'z' ? String(league.rank).toLowerCase() : null;
        return {
          username: String(u.username || name).toUpperCase(),
          country: u.country ? String(u.country).toUpperCase() : null,
          rank: rank ? rank.toUpperCase() : null,
          rankColor: rank ? (RANK_COLORS[rank] || '#9ca3af') : '#9ca3af',
          tr: typeof league?.tr === 'number' && league.tr > 0 ? Math.round(league.tr) : null,
          apm: typeof league?.apm === 'number' ? league.apm : null,
          pps: typeof league?.pps === 'number' ? league.pps : null,
          vs: typeof league?.vs === 'number' ? league.vs : null,
          xpLevel: typeof u.xp === 'number' && u.xp > 0 ? Math.floor(Math.pow(u.xp / 500, 0.4) + 1) : null,
          avatarDataUrl,
        };
      } catch {
        return null;
      }
    })
  );
  return results;
}

function getFfmpegPath() {
  const binName = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  if (process.resourcesPath) {
    const bundled = path.join(process.resourcesPath, 'bin', binName);
    if (fs.existsSync(bundled)) return bundled;
  }
  return 'ffmpeg';
}

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const proc = spawn(getFfmpegPath(), args, { stdio: ['pipe', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
    });
    proc.on('error', (err) => reject(new Error(`Failed to launch ffmpeg: ${err.message}`)));
    proc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exited with code ${code}:\n${stderr.slice(-1500)}`));
    });
  });
}

async function renderReplay({
  replayPath,
  outputPath,
  cacheDir,
  width = 1920,
  height = 1080,
  fps = 60,
  crf = 18,
  roundsSpec = '',
  appearancePath = '',
  graphicsPreset = 'high',
  bgOpacity = 100,
  boardOpacity = 85,
  bgmVolume = 1,
  sfxVolume = 1,
  engineSettings = null,
  countdown = true,
  showHeader = false,
  showScoreboard = true,
  splitRounds = false,
  signal = null,
  onProgress = () => {},
}) {
  const parsed = await readReplay(replayPath);
  const appearance = appearancePath ? await readAppearanceFile(appearancePath) : null;
  const selectedRounds = parseRoundSelection(roundsSpec, parsed.roundCount);
  onProgress({ stage: 'Fetching player profiles...', progress: 0.01 });
  const playerProfiles = await fetchPlayerProfiles(parsed.players);

  if (!(await hasPreparedClient(cacheDir))) {
    onProgress({ stage: 'First-time setup: downloading TETR.IO client...', progress: 0.02 });
    await prepareClient({ cacheDir, replayPath, onProgress });
  }

  const absOutput = path.resolve(outputPath);
  const outDir = path.dirname(absOutput);
  await fsp.mkdir(outDir, { recursive: true });

  // Use output directory on disk instead of /tmp (which is tmpfs RAM on Linux)
  const workDir = await fsp.mkdtemp(path.join(outDir, '.tetrio-render-tmp-'));
  const videoOnlyMp4 = path.join(workDir, 'video.mp4');
  const rawAudioPath = path.join(workDir, 'audio.f32le');

  let encoderMode = 'ffmpeg-pipe';
  const audioStream = fs.createWriteStream(rawAudioPath);

  // Spawn FFmpeg streaming video encoder immediately so raw RGBA frames never touch disk or accumulate in RAM
  const videoProc = spawn(
    getFfmpegPath(),
    [
      '-y',
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      `${width}x${height}`,
      '-r',
      String(fps),
      '-i',
      'pipe:0',
      '-c:v',
      'libx264',
      '-preset',
      'veryfast',
      '-crf',
      String(crf),
      '-pix_fmt',
      'yuv420p',
      '-movflags',
      '+faststart',
      videoOnlyMp4,
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] }
  );

  let videoStderr = '';
  videoProc.stderr.on('data', (c) => {
    videoStderr += c.toString();
  });
  const videoProcDone = new Promise((resolve, reject) => {
    videoProc.on('error', (err) => reject(new Error(`Failed to launch ffmpeg: ${err.message}`)));
    videoProc.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg video encoder exited with code ${code}:\n${videoStderr.slice(-1500)}`));
    });
  });

  const videoOverrides = { ...(engineSettings || {}) };
  if (Number(bgOpacity) === 0) videoOverrides.nobg = true;
  if (typeof boardOpacity === 'number' && !Number.isNaN(boardOpacity)) {
    videoOverrides.boardopacity = Math.max(0, Math.min(1, boardOpacity / 100));
  }

  const partition = `tetrio-render-${Date.now()}`;
  const ses = session.fromPartition(partition, { cache: false });
  await installOfflineClientProtocol(ses, cacheDir, { appearance, graphicsPreset, videoOverrides });

  const onProgressIpc = (_ev, data) => onProgress(data);
  const onEncoderModeIpc = (_ev, mode) => {
    encoderMode = mode;
  };
  const onVideoChunkIpc = (_ev, _buf) => {};
  const onRawFrameIpc = (_ev, buf) => {
    return new Promise((resolve) => {
      if (!videoProc.stdin.write(buf)) {
        videoProc.stdin.once('drain', resolve);
      } else {
        resolve();
      }
    });
  };
  const onAudioChunkIpc = (_ev, buf) => {
    return new Promise((resolve) => {
      if (!audioStream.write(buf)) {
        audioStream.once('drain', resolve);
      } else {
        resolve();
      }
    });
  };
  const onCapturePageIpc = async (_ev, payload) => {
    if (!payload || typeof payload.resultsHtml !== 'string') return null;
    let offWin = null;
    try {
      offWin = new BrowserWindow({
        width,
        height,
        show: false,
        transparent: true,
        frame: false,
        webPreferences: {
          session: ses,
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          offscreen: true,
        },
      });
      let latestImage = null;
      offWin.webContents.on('paint', (_e, _dirty, image) => {
        if (image && !image.isEmpty()) latestImage = image;
      });
      const extraCss = `
        html, body { background: transparent !important; overflow: hidden !important; margin: 0 !important; }
        #results { position: fixed !important; inset: 0 !important; margin: 0 auto !important; padding-top: 2.5vh !important; zoom: 0.84 !important; overflow: hidden !important; background: transparent !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }
        #multilogview { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; height: auto !important; overflow: visible !important; background: transparent !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }
        #multilogview .right_scroller { position: relative !important; top: 0 !important; height: auto !important; max-height: none !important; overflow: visible !important; padding-top: 2.5vh !important; padding-bottom: 44px !important; margin: 0 auto !important; }
        #footer { position: fixed !important; left: 0 !important; right: 0 !important; bottom: 0 !important; height: 34px !important; background: rgba(24, 38, 28, 0.92) !important; border-top: 1.5px solid rgba(110, 175, 125, 0.48) !important; display: flex !important; align-items: center !important; padding: 0 18px !important; box-sizing: border-box !important; z-index: 50 !important; opacity: 1 !important; transform: none !important; }
        #footer > *:not(#footer_text) { display: none !important; }
        #footer_text { font-family: HUN, sans-serif !important; font-size: 16px !important; font-weight: 600 !important; letter-spacing: 0.04em !important; color: #d8f3dc !important; text-transform: uppercase !important; line-height: 1 !important; white-space: nowrap !important; }
        #results_starter_anchor, #results_replayinfo_anchor, .watchreplay, .tweetreplay, .downloadreplay, #resubmitreplay_results, .disputed_submission, .retry_submission, #ceriad-soloresults-lb, #multilog_back, #multilog_download, #multilog_watch { display: none !important; }
      `;
      const html = `<!DOCTYPE html><html class="${payload.htmlClass || ''}" style="${payload.htmlStyle || ''}"><head><base href="https://tetr.io/">${payload.headHtml || ''}<style>${extraCss}</style></head><body class="${payload.bodyClass || ''}" style="${payload.bodyStyle || ''}" ${payload.bodyDataAttrs || ''}>${payload.resultsHtml}${payload.footerHtml || ''}</body></html>`;
      await offWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
        baseURLForDataURL: 'https://tetr.io/',
      });
      await offWin.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 120)))').catch(() => {});
      const layoutInfo = await offWin.webContents
        .executeJavaScript(`(() => {
          const el = document.querySelector('#multilogview .right_scroller') || document.getElementById('multilogview') || document.getElementById('results');
          const playersEl = document.getElementById('multilogplayers');
          const ml = document.getElementById('multilog');
          const ft = document.getElementById('footer');
          const footerH = ft ? Math.ceil(ft.getBoundingClientRect().height) : 0;
          const roundsTop = playersEl
            ? Math.max(0, Math.ceil(playersEl.getBoundingClientRect().bottom + 14))
            : (ml ? Math.max(0, Math.floor(ml.getBoundingClientRect().top)) : 0);
          return {
            fullH: el ? Math.ceil(el.scrollHeight) : ${height},
            roundsTop,
            footerH,
          };
        })()`)
        .catch(() => ({ fullH: height, roundsTop: 0, footerH: 0 }));
      const targetH = Math.max(height, Math.min(height * 4, Number(layoutInfo.fullH) || height));
      if (targetH > height) {
        latestImage = null;
        offWin.setSize(width, targetH);
      }
      offWin.webContents.invalidate();
      for (let i = 0; i < 20; i++) {
        if (latestImage && latestImage.getSize().height >= targetH) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      if (!latestImage || latestImage.isEmpty()) return null;
      return {
        dataUrl: latestImage.toDataURL(),
        roundsTop: Number(layoutInfo.roundsTop) || 0,
        footerH: Number(layoutInfo.footerH) || 0,
      };
    } catch {
      return null;
    } finally {
      try {
        if (offWin && !offWin.isDestroyed()) offWin.destroy();
      } catch {}
    }
  };

  ipcMain.on('render:progress', onProgressIpc);
  ipcMain.on('render:encoder-mode', onEncoderModeIpc);
  ipcMain.on('render:video-chunk', onVideoChunkIpc);
  ipcMain.handle('render:raw-frame', onRawFrameIpc);
  ipcMain.handle('render:audio-chunk', onAudioChunkIpc);
  ipcMain.handle('render:capture-page', onCapturePageIpc);

  const win = new BrowserWindow({
    width,
    height,
    show: false,
    useContentSize: true,
    webPreferences: {
      session: ses,
      preload: path.join(__dirname, 'preload-tetrio.js'),
      contextIsolation: false,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false,
    },
  });

  let aborted = false;
  const onAbort = () => {
    aborted = true;
    try {
      if (!win.isDestroyed()) win.destroy();
    } catch {}
    try {
      if (!videoProc.killed) videoProc.kill('SIGKILL');
    } catch {}
  };
  if (signal) {
    if (signal.aborted) onAbort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    if (aborted) throw new Error('Render stopped by user.');
    win.setMenuBarVisibility(false);
    win.webContents.on('console-message', (_ev, level, message) => {
      if (level >= 3) console.error('[TETR.IO render error]', message);
    });
    onProgress({ stage: 'Starting TETR.IO engine...', progress: 0.03 });
    await win.loadURL('https://tetr.io/');

    // Inject CSS to completely remove TETR.IO's replay tool UI
    await win.webContents.insertCSS(HIDE_REPLAY_UI_CSS);

    // Inject export runner script
    const runnerSource = await fsp.readFile(path.join(__dirname, 'injected', 'export-runner.js'), 'utf8');
    await win.webContents.executeJavaScript(`${runnerSource}\n;true;`);

    const replayJson = JSON.stringify({ ...parsed.replay, id: null, shortid: null });
    const result = await win.webContents.executeJavaScript(
      `window.__runReplayExport(${JSON.stringify({
        replayJson,
        singleplayer: parsed.singleplayer,
        width,
        height,
        fps,
        maxSeconds: parsed.estimatedSeconds,
        selectedRounds,
        showHeader,
        showScoreboard: Boolean(showScoreboard),
        scoreboard: parsed.scoreboard,
        playerProfiles,
        roundCount: parsed.roundCount,
        bgOpacity: Number(bgOpacity),
        bgmVolume: Number(bgmVolume),
        sfxVolume: Number(sfxVolume),
        countdown: Boolean(countdown),
      })})`
    );
    if (aborted) throw new Error('Render stopped by user.');

    videoProc.stdin.end();
    await videoProcDone;
    await new Promise((r) => audioStream.end(r));

    onProgress({ stage: 'Muxing MP4 with FFmpeg...', progress: 0.94 });
    console.log(
      `[Render stats] encodedFrames=${result.encodedFrames}, simFrames=${result.totalSimulatedFrames}, fps=${fps}, sfx=${result.sfxCount}, bgmOps=${result.bgmOpsCount}`
    );

    const audioStat = await fsp.stat(rawAudioPath);
    const hasAudio = audioStat.size > 0;
    const sampleRate = result.sampleRate || 48000;

    if (hasAudio) {
      await runFfmpeg([
        '-y',
        '-i',
        videoOnlyMp4,
        '-f',
        'f32le',
        '-ar',
        String(sampleRate),
        '-ac',
        '2',
        '-i',
        rawAudioPath,
        '-c:v',
        'copy',
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-shortest',
        '-movflags',
        '+faststart',
        absOutput,
      ]);
    } else {
      await fsp.copyFile(videoOnlyMp4, absOutput);
    }

    const roundFiles = [];
    if (splitRounds && Array.isArray(result.roundRanges) && result.roundRanges.length > 1) {
      const base = path.basename(absOutput, path.extname(absOutput));
      const roundsDir = path.join(path.dirname(absOutput), `${base}-rounds`);
      await fsp.mkdir(roundsDir, { recursive: true });

      for (const rr of result.roundRanges) {
        const startSec = (rr.startFrame / fps).toFixed(4);
        const durSec = Math.max(0.1, (rr.endFrame - rr.startFrame) / fps).toFixed(4);
        const clipPath = path.join(roundsDir, `round-${String(rr.round).padStart(2, '0')}.mp4`);
        await runFfmpeg([
          '-y',
          '-ss',
          startSec,
          '-i',
          absOutput,
          '-t',
          durSec,
          '-c',
          'copy',
          '-movflags',
          '+faststart',
          clipPath,
        ]);
        roundFiles.push(clipPath);
      }
    }

    onProgress({ stage: 'Render complete!', progress: 1 });
    return {
      outputPath: absOutput,
      roundFiles,
      frames: result.encodedFrames,
      fps,
      durationSec: result.encodedFrames / fps,
      encoderMode,
    };
  } catch (err) {
    if (aborted) throw new Error('Render stopped by user.');
    throw err;
  } finally {
    signal?.removeEventListener('abort', onAbort);
    ipcMain.removeListener('render:progress', onProgressIpc);
    ipcMain.removeListener('render:encoder-mode', onEncoderModeIpc);
    ipcMain.removeListener('render:video-chunk', onVideoChunkIpc);
    ipcMain.removeHandler('render:raw-frame');
    ipcMain.removeHandler('render:audio-chunk');
    ipcMain.removeHandler('render:capture-page');
    if (!win.isDestroyed()) win.destroy();
    try {
      if (!videoProc.killed) videoProc.kill('SIGKILL');
    } catch {}
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}

module.exports = {
  renderReplay,
};

