const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { BrowserWindow, session, ipcMain } = require('electron');
const { installOfflineClientProtocol, hasPreparedClient, prepareClient } = require('./client-cache');
const { HIDE_REPLAY_UI_CSS } = require('./client-patcher');
const { readReplay, readAppearanceFile, parseRoundSelection } = require('./replay');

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

const encoderProbeCache = new Map();

function buildEncoderArgs(encoderName, crf, vaapiDevice = '/dev/dri/renderD128') {
  switch (encoderName) {
    case 'h264_nvenc':
      return {
        inputArgs: [],
        outputArgs: ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'vbr', '-cq', String(crf), '-b:v', '0', '-pix_fmt', 'yuv420p'],
      };
    case 'h264_amf':
      return {
        inputArgs: [],
        outputArgs: ['-c:v', 'h264_amf', '-bf', '0', '-quality', 'balanced', '-rc', 'cqp', '-qp_i', String(crf), '-qp_p', String(crf), '-pix_fmt', 'yuv420p'],
      };
    case 'h264_qsv':
      return {
        inputArgs: [],
        outputArgs: ['-c:v', 'h264_qsv', '-bf', '0', '-preset', 'veryfast', '-global_quality', String(crf), '-pix_fmt', 'nv12'],
      };
    case 'h264_vaapi': {
      const vaapiQp = Math.max(10, Math.min(51, Number(crf) - 4));
      return {
        inputArgs: ['-vaapi_device', vaapiDevice],
        outputArgs: [
          '-filter_threads',
          '4',
          '-sws_flags',
          'fast_bilinear',
          '-vf',
          'format=nv12,hwupload',
          '-c:v',
          'h264_vaapi',
          '-bf',
          '0',
          '-rc_mode',
          'CQP',
          '-qp',
          String(vaapiQp),
          '-g',
          '60',
        ],
      };
    }
    case 'h264_videotoolbox':
      return {
        inputArgs: [],
        outputArgs: [
          '-c:v',
          'h264_videotoolbox',
          '-q:v',
          String(Math.max(1, Math.min(100, Math.round(100 - crf * 2.5)))),
          '-pix_fmt',
          'yuv420p',
        ],
      };
    case 'libx264':
    default:
      return {
        inputArgs: [],
        outputArgs: ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-pix_fmt', 'yuv420p'],
      };
  }
}

function probeEncoder(ffmpegPath, encoderName, crf, vaapiDevice) {
  const cacheKey = `${ffmpegPath}::${encoderName}::${vaapiDevice || ''}`;
  if (encoderProbeCache.has(cacheKey)) {
    return Promise.resolve(encoderProbeCache.get(cacheKey));
  }
  return new Promise((resolve) => {
    const { inputArgs, outputArgs } = buildEncoderArgs(encoderName, crf, vaapiDevice);
    const args = [
      '-hide_banner',
      '-loglevel',
      'error',
      ...inputArgs,
      '-f',
      'rawvideo',
      '-pix_fmt',
      'rgba',
      '-s',
      '128x128',
      '-r',
      '30',
      '-i',
      'pipe:0',
      '-frames:v',
      '5',
      ...outputArgs,
      '-f',
      'null',
      '-',
    ];
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      encoderProbeCache.set(cacheKey, ok);
      resolve(ok);
    };
    const proc = spawn(ffmpegPath, args, { stdio: ['pipe', 'ignore', 'ignore'] });
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch { }
      finish(false);
    }, 2500);
    proc.on('error', () => finish(false));
    proc.on('close', (code) => finish(code === 0));
    try {
      proc.stdin.on('error', () => { });
      const frameBuf = Buffer.alloc(128 * 128 * 4);
      for (let i = 0; i < 5; i++) {
        proc.stdin.write(frameBuf);
      }
      proc.stdin.end();
    } catch {
      finish(false);
    }
  });
}

async function resolveVideoEncoder(ffmpegPath, requested = 'auto', crf = 18, onProgress = () => { }) {
  const req = String(requested || 'auto').toLowerCase();
  if (req === 'libx264' || req === 'cpu') {
    return { name: 'libx264', fallback: false, ...buildEncoderArgs('libx264', crf) };
  }

  const platformAuto =
    process.platform === 'win32'
      ? ['h264_nvenc', 'h264_amf', 'h264_qsv']
      : process.platform === 'darwin'
        ? ['h264_videotoolbox']
        : ['h264_nvenc', 'h264_vaapi', 'h264_qsv'];

  const candidates = req === 'auto' ? platformAuto : [req];
  for (const cand of candidates) {
    if (cand === 'h264_vaapi') {
      for (const dev of ['/dev/dri/renderD128', '/dev/dri/renderD129']) {
        if (fs.existsSync(dev) && (await probeEncoder(ffmpegPath, 'h264_vaapi', crf, dev))) {
          return { name: 'h264_vaapi', fallback: false, ...buildEncoderArgs('h264_vaapi', crf, dev) };
        }
      }
    } else if (await probeEncoder(ffmpegPath, cand, crf)) {
      return { name: cand, fallback: false, ...buildEncoderArgs(cand, crf) };
    }
  }

  const fallback = req !== 'auto';
  if (fallback) {
    onProgress({ stage: `${req} unavailable, falling back to CPU (libx264)...`, progress: 0.02 });
  }
  return { name: 'libx264', fallback, ...buildEncoderArgs('libx264', crf) };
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
  encoder = 'auto',
  bgOpacity = 100,
  boardOpacity = 85,
  bgmVolume = 1,
  sfxVolume = 1,
  engineSettings = null,
  countdown = true,
  showProfile = true,
  showHeader = false,
  showScoreboard = true,
  splitRounds = false,
  signal = null,
  onProgress = () => { },
}) {
  const parsed = await readReplay(replayPath);
  const modeLower = String(parsed.mode || '').toLowerCase();
  const isZenith = modeLower === 'zenith' || modeLower === 'zenithex';
  const countdownAllowed = !isZenith;
  const effectiveCountdown = countdownAllowed ? Boolean(countdown) : false;
  const effectiveScoreboard = !parsed.singleplayer && Boolean(showScoreboard);
  const appearance = appearancePath ? await readAppearanceFile(appearancePath) : null;
  const selectedRounds = parseRoundSelection(roundsSpec, parsed.roundCount);

  if (!(await hasPreparedClient(cacheDir))) {
    onProgress({ stage: 'First-time setup: downloading TETR.IO client...', progress: 0.02 });
    await prepareClient({ cacheDir, replayPath, onProgress });
  }

  const absOutput = path.resolve(outputPath);
  const outDir = path.dirname(absOutput);
  await fsp.mkdir(outDir, { recursive: true });

  // Use output directory on disk instead of /tmp (which is tmpfs RAM on Linux)
  const workDir = await fsp.mkdtemp(path.join(outDir, '.tetrio-render-tmp-'));
  const videoOnlyMkv = path.join(workDir, 'video.mkv');
  const rawAudioPath = path.join(workDir, 'audio.f32le');

  let encoderMode = 'ffmpeg-pipe';
  const audioStream = fs.createWriteStream(rawAudioPath);

  const ffmpegPath = getFfmpegPath();
  let resolvedEncoder = null;
  let videoProc = null;
  let videoStderr = '';
  let videoProcDone = null;

  function ensureVideoProc(mode = 'ffmpeg-pipe') {
    if (videoProc) return;
    if (mode === 'webcodecs') {
      encoderMode = 'webcodecs';
      console.log('[Encoder] Using WebCodecs VideoEncoder (GPU) + FFmpeg stream-copy remux');
      onProgress({ stage: 'Using encoder: WebCodecs (GPU)', encoder: 'webcodecs', progress: 0.02 });
      videoProc = spawn(
        ffmpegPath,
        ['-y', '-fflags', '+genpts', '-f', 'h264', '-r', String(fps), '-i', 'pipe:0', '-c:v', 'copy', videoOnlyMkv],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );
    } else {
      encoderMode = 'ffmpeg-pipe';
      videoProc = spawn(
        ffmpegPath,
        [
          ...resolvedEncoder.inputArgs,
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
          ...resolvedEncoder.outputArgs,
          videoOnlyMkv,
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] }
      );
    }
    videoProc.stderr.on('data', (c) => {
      videoStderr += c.toString();
    });
    videoProcDone = new Promise((resolve, reject) => {
      videoProc.on('error', (err) => reject(new Error(`Failed to launch ffmpeg: ${err.message}`)));
      videoProc.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`ffmpeg video encoder exited with code ${code}:\n${videoStderr.slice(-1500)}`));
      });
    });
  }

  resolvedEncoder = await resolveVideoEncoder(ffmpegPath, encoder, crf, onProgress);
  if (String(encoder || 'auto').toLowerCase() === 'libx264' || String(encoder || 'auto').toLowerCase() === 'cpu') {
    console.log(`[Encoder] Using ${resolvedEncoder.name}`);
    onProgress({ stage: `Using encoder: ${resolvedEncoder.name}`, encoder: resolvedEncoder.name, progress: 0.02 });
    ensureVideoProc('ffmpeg-pipe');
  }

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
    if (mode !== 'webcodecs' && !videoProc) {
      console.log(`[Encoder] Using ${resolvedEncoder.name}${resolvedEncoder.fallback ? ` (fallback from ${encoder})` : ''}`);
      onProgress({ stage: `Using encoder: ${resolvedEncoder.name}`, encoder: resolvedEncoder.name, progress: 0.02 });
    }
    ensureVideoProc(mode);
  };
  const onVideoChunkIpc = (_ev, buf) => {
    ensureVideoProc('webcodecs');
    return new Promise((resolve) => {
      if (!videoProc.stdin.write(buf)) {
        videoProc.stdin.once('drain', resolve);
      } else {
        resolve();
      }
    });
  };
  const onRawFrameIpc = (_ev, buf) => {
    ensureVideoProc('ffmpeg-pipe');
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
        useContentSize: true,
        enableLargerThanScreen: true,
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
      const footerBg = isZenith ? 'rgba(24, 28, 39, 0.92)' : 'rgba(24, 38, 28, 0.92)';
      const footerBorder = isZenith ? 'rgba(101, 116, 151, 0.55)' : 'rgba(110, 175, 125, 0.48)';
      const footerTextCol = isZenith ? '#b8c8eb' : '#d8f3dc';
      const extraCss = payload.isProfileModal
        ? `
        html, body { width: 100% !important; height: 100% !important; background: transparent !important; overflow: hidden !important; margin: 0 !important; padding: 0 !important; }
        .oob_modal.tetra_modal { position: relative !important; top: 0 !important; left: 0 !important; transform: none !important; margin: 24px !important; opacity: 1 !important; animation: none !important; transition: none !important; max-height: none !important; background-color: rgba(36, 62, 37, 0.7) !important; }
        .tetra_modal_close, .tetra_modal_action, .tetra_modal_jump { display: none !important; }
      `
        : `
        html, body { width: 100% !important; height: 100% !important; background: transparent !important; overflow: hidden !important; margin: 0 !important; padding: 0 !important; }
        #results { position: fixed !important; ${payload.isFullStats ? 'top: 0 !important; left: 0 !important; right: 0 !important; bottom: auto !important; height: auto !important; max-height: none !important; overflow: visible !important;' : 'inset: 0 !important; overflow: hidden !important; justify-content: safe center !important;'} margin: 0 auto !important; padding: ${payload.isFullStats ? '1.2vh 0 64px 0' : (isZenith ? '1.2vh 0 44px 0' : '2.5vh 0 44px 0')} !important; display: flex !important; flex-direction: column !important; align-items: center !important; zoom: ${isZenith ? '0.66' : '0.84'} !important; background: transparent !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }
        #results > .scroller_block { margin-left: auto !important; margin-right: auto !important; }
        #multilogview { position: fixed !important; top: 0 !important; left: 0 !important; right: 0 !important; height: auto !important; overflow: visible !important; background: transparent !important; opacity: 1 !important; transform: none !important; transition: none !important; animation: none !important; }
        #multilogview .right_scroller { position: relative !important; top: 0 !important; height: auto !important; max-height: none !important; overflow: visible !important; padding-top: 2.5vh !important; padding-bottom: 56px !important; margin: 0 auto !important; }
        #multilog { height: auto !important; max-height: none !important; overflow: visible !important; }
        #footer { position: fixed !important; left: 0 !important; right: 0 !important; bottom: 0 !important; margin: 0 !important; height: 34px !important; width: 100% !important; max-width: none !important; background: ${footerBg} !important; border-top: 1.5px solid ${footerBorder} !important; display: ${isZenith ? 'none' : 'flex'} !important; align-items: center !important; padding: 0 18px !important; box-sizing: border-box !important; z-index: 50 !important; opacity: 1 !important; transform: none !important; }
        #footer > *:not(#footer_text) { display: none !important; }
        #footer_text { font-family: HUN, sans-serif !important; font-size: 16px !important; font-weight: 600 !important; letter-spacing: 0.04em !important; color: ${footerTextCol} !important; text-transform: uppercase !important; line-height: 1 !important; white-space: nowrap !important; }
        #results_starter_anchor, #results_replayinfo_anchor, .watchreplay, .tweetreplay, .downloadreplay, #resubmitreplay_results, .disputed_submission, .retry_submission, #ceriad-soloresults-lb, #multilog_back, #multilog_download, #multilog_watch { display: none !important; }
      `;
      const html = `<!DOCTYPE html><html class="${payload.htmlClass || ''}" style="${payload.htmlStyle || ''}"><head><base href="https://tetr.io/">${payload.headHtml || ''}<style>${extraCss}</style></head><body class="${payload.bodyClass || ''}" style="${payload.bodyStyle || ''}" ${payload.bodyDataAttrs || ''}>${payload.resultsHtml}${payload.footerHtml || ''}</body></html>`;
      await offWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
        baseURLForDataURL: 'https://tetr.io/',
      });
      await offWin.webContents
        .executeJavaScript(
          `document.fonts.ready
            .then(() => Promise.all([...document.images].filter(i => !i.complete).map(i => new Promise(r => { i.onload = r; i.onerror = r; setTimeout(r, 2500); }))))
            .then(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 220)))))`
        )
        .catch(() => { });
      if (payload.isProfileModal) {
        const modalRect = await offWin.webContents
          .executeJavaScript(`(() => {
            const el = document.querySelector('.tetra_modal');
            if (!el) return null;
            const r = el.getBoundingClientRect();
            const pad = 16;
            const x = Math.max(0, Math.floor(r.left - pad));
            const y = Math.max(0, Math.floor(r.top - pad));
            const right = Math.min(${width}, Math.ceil(r.right + pad));
            const bottom = Math.min(${height}, Math.ceil(r.bottom + pad));
            return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
          })()`)
          .catch(() => null);
        latestImage = null;
        offWin.webContents.invalidate();
        for (let i = 0; i < 20; i++) {
          if (latestImage) break;
          await new Promise((r) => setTimeout(r, 40));
        }
        const pageImg = await offWin.webContents.capturePage(modalRect || undefined);
        if (!pageImg || pageImg.isEmpty()) return null;
        return { dataUrl: pageImg.toDataURL() };
      }
      const layoutInfo = await offWin.webContents
        .executeJavaScript(`(() => {
          const resEl = document.getElementById('results');
          if (${Number(payload.forcedRootFontPx) > 0 ? 'true' : 'false'}) {
            document.documentElement.style.setProperty('font-size', '${Number(payload.forcedRootFontPx) || 16}px', 'important');
          }
          if (${Number(payload.forcedResFontPx) > 0 ? 'true' : 'false'} && resEl) {
            resEl.style.setProperty('font-size', '${Number(payload.forcedResFontPx) || 16}px', 'important');
          }
          if (${Number(payload.forcedZoom) > 0 ? 'true' : 'false'} && resEl) {
            resEl.style.setProperty('zoom', '${Number(payload.forcedZoom) || 0.66}', 'important');
          } else if (${isZenith && !payload.isFullStats ? 'true' : 'false'} && resEl) {
            const avail = ${height} - 44;
            const curZoom = parseFloat(getComputedStyle(resEl).zoom) || 0.66;
            const zoomedH = resEl.scrollHeight * curZoom;
            if (zoomedH > avail && zoomedH > 0) {
              const nextZoom = Math.max(0.42, Math.min(0.75, curZoom * (avail / (zoomedH + 16))));
              resEl.style.setProperty('zoom', String(nextZoom), 'important');
            }
          }
          if (${payload.isFullStats && Number(payload.forcedTop) > 0 ? 'true' : 'false'} && resEl) {
            const curZ = parseFloat(getComputedStyle(resEl).zoom) || 0.66;
            resEl.style.setProperty('padding-top', Math.round(${Number(payload.forcedTop) || 0} / curZ) + 'px', 'important');
          }
          const cssW = window.innerWidth || ${width};
          const cssH = window.innerHeight || ${height};
          const cssToTarget = ${width} / Math.max(1, cssW);
          const mlView = document.getElementById('multilogview');
          const el = document.querySelector('#multilogview .right_scroller') || mlView || resEl;
          const playersEl = document.getElementById('multilogplayers');
          const ml = document.getElementById('multilog');
          const ft = document.getElementById('footer');
          const rawFooterH = ft ? Math.ceil(ft.getBoundingClientRect().height) : 0;
          if (!resEl && el && mlView && !${Number(payload.roundCount) > 7 ? 'true' : 'false'}) {
            const avail = Math.max(200, cssH - rawFooterH - 8);
            const curMlZoom = parseFloat(getComputedStyle(el).zoom) || 1;
            const zoomedH = el.scrollHeight * curMlZoom;
            if (zoomedH > avail && zoomedH > 0) {
              const nextMlZoom = Math.max(0.32, Math.min(1, curMlZoom * (avail / (zoomedH + 12))));
              el.style.setProperty('zoom', String(nextMlZoom), 'important');
            }
          }
          const rawRoundsTop = playersEl
            ? Math.max(0, Math.ceil(playersEl.getBoundingClientRect().bottom + 14))
            : (ml ? Math.max(0, Math.floor(ml.getBoundingClientRect().top)) : 0);
          const fullZoom = resEl ? (parseFloat(getComputedStyle(resEl).zoom) || 0.66) : 0.66;
          const mlZoom = el ? (parseFloat(getComputedStyle(el).zoom) || 1) : 1;
          const rootFontPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
          const resFontPx = resEl ? (parseFloat(getComputedStyle(resEl).fontSize) || 16) : 16;
          const firstBlock = resEl ? resEl.querySelector('.scroller_block') : null;
          const topOffset = firstBlock ? Math.max(0, Math.round(firstBlock.getBoundingClientRect().top)) : 0;
          const allRows = document.querySelectorAll('#multilog .multilog_result');
          const lastRow = allRows.length > 0 ? allRows[allRows.length - 1] : null;
          const mlBottom = Math.max(
            ml ? Math.ceil(ml.getBoundingClientRect().bottom) : 0,
            lastRow ? Math.ceil(lastRow.getBoundingClientRect().bottom) : 0
          ) + Math.max(56, rawFooterH + 20);
          const rawFullH = ${payload.isFullStats ? 'true' : 'false'} && resEl
            ? Math.ceil(Math.max(resEl.getBoundingClientRect().height, resEl.scrollHeight * fullZoom)) + 64
            : (${isZenith ? 'true' : 'false'} ? cssH : (el ? Math.max(Math.ceil(el.scrollHeight * mlZoom), mlBottom) : cssH));
          return {
            cssW,
            cssH,
            rawFullH,
            rawFooterH,
            fullH: Math.ceil(rawFullH * cssToTarget),
            roundsTop: Math.round(rawRoundsTop * cssToTarget),
            footerH: Math.round(rawFooterH * cssToTarget),
            usedZoom: fullZoom,
            topOffset,
            rootFontPx,
            resFontPx,
            dpr: window.devicePixelRatio || 1,
          };
        })()`)
        .catch(() => ({ cssW: width, cssH: height, rawFullH: height, rawFooterH: 0, fullH: height, roundsTop: 0, footerH: 0, usedZoom: 0.66, topOffset: 0, rootFontPx: 16, resFontPx: 16, dpr: 1 }));
      const cssW = Math.max(1, Number(layoutInfo.cssW) || width);
      const cssH = Math.max(1, Number(layoutInfo.cssH) || height);
      const maxCapCss = payload.isFullStats ? cssH * 6 : cssH * 4;
      const targetCssH = Math.max(cssH, Math.min(maxCapCss, Number(layoutInfo.rawFullH) || cssH));
      const targetH = Math.max(height, Math.round(targetCssH * (width / cssW)));
      if (targetCssH > cssH) {
        latestImage = null;
        offWin.setContentSize(cssW, targetCssH);
        await offWin.webContents
          .executeJavaScript('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
          .catch(() => {});
      }
      offWin.webContents.invalidate();
      for (let i = 0; i < 20; i++) {
        const imgScale = latestImage ? (latestImage.getSize().width / cssW) : 1;
        if (latestImage && latestImage.getSize().height >= Math.round(targetCssH * imgScale)) break;
        await new Promise((r) => setTimeout(r, 40));
      }
      if (!latestImage || latestImage.isEmpty()) return null;
      const baseDataUrl = latestImage.toDataURL();
      const imgScale = Math.max(0.1, latestImage.getSize().width / cssW);
      const actualCssH = Math.max(1, Math.round(latestImage.getSize().height / imgScale));
      const extraSlices = [];
      if (targetCssH > actualCssH + 4) {
        const footerCssH = Number(layoutInfo.rawFooterH) || 0;
        const stepH = Math.max(100, actualCssH - footerCssH);
        for (let offset = stepH; offset < targetCssH; offset += stepH) {
          await offWin.webContents
            .executeJavaScript(`new Promise((resolve) => {
              const target = document.querySelector('#multilogview .right_scroller') || document.getElementById('multilogview') || document.getElementById('results');
              if (target) target.style.setProperty('margin-top', '-${offset}px', 'important');
              const ft = document.getElementById('footer');
              if (ft) ft.style.setProperty('display', 'none', 'important');
              requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 60)));
            })`)
            .catch(() => {});
          latestImage = null;
          offWin.webContents.invalidate();
          for (let j = 0; j < 20; j++) {
            if (latestImage) break;
            await new Promise((r) => setTimeout(r, 40));
          }
          if (latestImage && !latestImage.isEmpty()) {
            extraSlices.push({ offset, dataUrl: latestImage.toDataURL() });
          }
        }
      }
      return {
        dataUrl: baseDataUrl,
        extraSlices: extraSlices.length > 0 ? extraSlices : undefined,
        targetH,
        actualCssH,
        roundsTop: Number(layoutInfo.roundsTop) || 0,
        footerH: Number(layoutInfo.footerH) || 0,
        usedZoom: Number(layoutInfo.usedZoom) || 0.66,
        topOffset: Number(layoutInfo.topOffset) || 0,
        rootFontPx: Number(layoutInfo.rootFontPx) || 16,
        resFontPx: Number(layoutInfo.resFontPx) || 16,
      };
    } catch {
      return null;
    } finally {
      try {
        if (offWin && !offWin.isDestroyed()) offWin.destroy();
      } catch { }
    }
  };

  ipcMain.on('render:progress', onProgressIpc);
  ipcMain.on('render:encoder-mode', onEncoderModeIpc);
  ipcMain.handle('render:video-chunk', onVideoChunkIpc);
  ipcMain.handle('render:raw-frame', onRawFrameIpc);
  ipcMain.handle('render:audio-chunk', onAudioChunkIpc);
  ipcMain.handle('render:capture-page', onCapturePageIpc);

  const win = new BrowserWindow({
    width,
    height,
    show: false,
    useContentSize: true,
    enableLargerThanScreen: true,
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
    } catch { }
    try {
      if (videoProc && !videoProc.killed) videoProc.kill('SIGKILL');
    } catch { }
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
        isZenith,
        width,
        height,
        fps,
        maxSeconds: parsed.estimatedSeconds,
        selectedRounds,
        showHeader,
        showScoreboard: effectiveScoreboard,
        scoreboard: parsed.scoreboard,
        players: parsed.players || [],
        roundCount: parsed.roundCount,
        bgOpacity: Number(bgOpacity),
        bgmVolume: Number(bgmVolume),
        sfxVolume: Number(sfxVolume),
        countdown: effectiveCountdown,
        showProfile: Boolean(showProfile),
        encoder,
        crf,
      })})`
    );
    if (aborted) throw new Error('Render stopped by user.');

    if (videoProc) {
      videoProc.stdin.end();
      await videoProcDone;
    }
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
        videoOnlyMkv,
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
      await runFfmpeg(['-y', '-i', videoOnlyMkv, '-c:v', 'copy', '-movflags', '+faststart', absOutput]);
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
    ipcMain.removeHandler('render:video-chunk');
    ipcMain.removeHandler('render:raw-frame');
    ipcMain.removeHandler('render:audio-chunk');
    ipcMain.removeHandler('render:capture-page');
    if (!win.isDestroyed()) win.destroy();
    try {
      if (videoProc && !videoProc.killed) videoProc.kill('SIGKILL');
    } catch { }
    await fsp.rm(workDir, { recursive: true, force: true }).catch(() => { });
    try {
      const entries = await fsp.readdir(outDir, { withFileTypes: true });
      for (const ent of entries) {
        if (ent.isDirectory() && ent.name.startsWith('.tetrio-render-tmp-')) {
          await fsp.rm(path.join(outDir, ent.name), { recursive: true, force: true }).catch(() => {});
        }
      }
    } catch {}
    await ses.clearCache().catch(() => {});
  }
}

module.exports = {
  renderReplay,
};

