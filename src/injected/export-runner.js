// Runs inside the hidden TETR.IO Electron window to export a replay cleanly
// with TETR.IO's replay tool UI completely removed.
window.__runReplayExport = async function ({
  replayJson,
  singleplayer,
  isZenith = false,
  width,
  height,
  fps,
  maxSeconds,
  selectedRounds,
  showHeader = false,
  showScoreboard = true,
  scoreboard = null,
  players = [],
  roundCount = 1,
  bgOpacity = 100,
  bgmVolume = 1,
  sfxVolume = 1,
  countdown = true,
  showProfile = true,
  encoder = 'auto',
  crf = 18,
}) {
  window.__enableReplayCountdown = Boolean(countdown);
  const bridge = window.__rendererBridge;

  // 1. Wait for TETR.IO engine (__native), preload, & entry screen
  let offlineEntered = false;
  for (let i = 0; i < 120; i++) {
    const preload = document.getElementById('preload');
    const btn = document.getElementById('entry_button');
    if (btn && !offlineEntered && (btn.offsetParent !== null || preload?.classList.contains('ready'))) {
      btn.click();
      offlineEntered = true;
    }
    const patchClose = document.querySelector('.patchnotes .pri, .patchnotes button');
    if (patchClose) patchClose.click();
    if (
      window.__native &&
      preload &&
      preload.classList.contains('ready') &&
      preload.classList.contains('hidden')
    ) {
      break;
    }
    await new Promise((r) => setTimeout(r, 250));
  }

  const native = window.__native;
  if (!native) throw new Error('TETR.IO engine (__native) did not initialize.');

  // 2. Import replay via drag-and-drop onto #menus
  bridge.sendProgress({ stage: 'Loading replay into TETR.IO engine...', progress: 0.05 });
  const data = new DataTransfer();
  data.items.add(
    new File([replayJson], singleplayer ? 'input.ttr' : 'input.ttrm', { type: 'application/json' })
  );
  document.getElementById('menus').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));

  const startSelector = singleplayer ? '#watchreplay_results' : '#multilog .multilog_result';
  let startEl = null;
  for (let i = 0; i < 60; i++) {
    startEl = document.querySelector(startSelector);
    if (startEl && startEl.offsetParent !== null) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  if (!startEl || startEl.offsetParent === null) throw new Error('TETR.IO did not open replay import dialog.');

  // Ensure TETR.IO's stage layout & PixiJS WebGL buffer match the exact requested resolution
  // Lock viewport dimensions & DPR to requested render resolution so OS screen size / DPI never clamps PixiJS quality
  try {
    Object.defineProperty(window, 'innerWidth', { get: () => width, configurable: true });
    Object.defineProperty(window, 'innerHeight', { get: () => height, configurable: true });
    Object.defineProperty(window, 'devicePixelRatio', { get: () => 1, configurable: true });
  } catch { }
  try {
    if (native.app?.renderer) {
      native.app.renderer.resolution = 1;
      native.app.renderer.resize(width, height);
    }
    if (native.foreground?.renderer) {
      native.foreground.renderer.resolution = 1;
      native.foreground.renderer.resize(width, height);
    }
  } catch { }
  window.dispatchEvent(new Event('resize'));
  await new Promise((r) => setTimeout(r, 150));
  try {
    if (native.app?.renderer && (native.app.view?.width !== width || native.app.view?.height !== height)) {
      native.app.renderer.resize(width, height);
    }
    if (native.foreground?.renderer && (native.foreground.view?.width !== width || native.foreground.view?.height !== height)) {
      native.foreground.renderer.resize(width, height);
    }
  } catch { }

  // Capture TETR.IO's native .tetra_modal profile cards BEFORE freezing timers
  const loadedProfiles = [];
  const targetPlayers = (Array.isArray(players) ? players : []).slice(0, singleplayer ? 1 : 2);
  if (showProfile && typeof native.openProfile === 'function' && targetPlayers.length > 0) {
    bridge.sendProgress({ stage: 'Fetching player profiles...', progress: 0.025 });
    const prevJsonFlag = window.X_USE_JSON_API_USE_ON_BOT_ACCOUNT_ONLY;
    window.X_USE_JSON_API_USE_ON_BOT_ACCOUNT_ONLY = true;
    try {
      for (const p of targetPlayers) {
        const pName = typeof p === 'string' ? p : p?.username;
        if (!pName || pName.startsWith('Player ')) {
          loadedProfiles.push(null);
          continue;
        }
        try {
          for (const m of document.querySelectorAll('.oob_modal.tetra_modal')) m.remove();
          native.openProfile({ username: String(pName).toLowerCase() });

          let modalEl = null;
          for (let i = 0; i < 60; i++) {
            const candidate = document.querySelector('.oob_modal.tetra_modal');
            if (candidate && !candidate.classList.contains('busy')) {
              modalEl = candidate;
              break;
            }
            await new Promise((r) => setTimeout(r, 100));
          }
          if (modalEl) {
            await new Promise((r) => setTimeout(r, 250));
            const headHtml = [...document.querySelectorAll('head link[rel="stylesheet"], head style')]
              .map((el) => el.outerHTML)
              .join('');
            const bodyDataAttrs = [...document.body.attributes]
              .filter((a) => a.name.startsWith('data-'))
              .map((a) => `${a.name}="${a.value.replace(/"/g, '&quot;')}"`)
              .join(' ');
            const captured = await bridge.capturePage({
              isProfileModal: true,
              headHtml,
              htmlClass: document.documentElement.className,
              htmlStyle: document.documentElement.getAttribute('style') || '',
              bodyClass: document.body.className,
              bodyStyle: document.body.getAttribute('style') || '',
              bodyDataAttrs,
              resultsHtml: modalEl.outerHTML,
            });
            const closeBtn = modalEl.querySelector('.tetra_modal_close');
            if (closeBtn) closeBtn.click();
            else modalEl.remove();
            await new Promise((r) => setTimeout(r, 80));

            if (captured?.dataUrl) {
              const cardImg = await new Promise((resolve) => {
                const im = new Image();
                im.onload = () => resolve(im);
                im.onerror = () => resolve(null);
                im.src = captured.dataUrl;
              });
              loadedProfiles.push(cardImg ? { username: pName, cardImg } : null);
            } else {
              loadedProfiles.push(null);
            }
          } else {
            const stuck = document.querySelector('.oob_modal.tetra_modal');
            if (stuck) {
              const closeBtn = stuck.querySelector('.tetra_modal_close');
              if (closeBtn) closeBtn.click();
              else stuck.remove();
            }
            loadedProfiles.push(null);
          }
        } catch {
          loadedProfiles.push(null);
        }
      }
    } finally {
      window.X_USE_JSON_API_USE_ON_BOT_ACCOUNT_ONLY = prevJsonFlag;
    }
  }

  // 3. Freeze virtual clock right before starting replay playback
  try {
    native.audio?.BgmKill?.();
  } catch { }
  window.__timeline.freeze();
  window.__timeline.restartOrigin();
  window.__offlineSfx.length = 0;

  // Determine target rounds to render
  const targetRounds =
    Array.isArray(selectedRounds) && selectedRounds.length > 0
      ? selectedRounds
      : Array.from({ length: Math.max(1, roundCount) }, (_, idx) => idx + 1);

  let pixiDetached = false;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });

  let videoEncoder = null;
  let webCodecsError = null;
  let pendingChunkSend = Promise.resolve();
  let pendingRawFrames = [];

  const initWebCodecs = async () => {
    const reqEnc = String(encoder || 'auto').toLowerCase();
    if (reqEnc === 'libx264' || reqEnc === 'cpu') return false;
    if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function') return false;

    const pixelScale = (width * height) / (1920 * 1080);
    const fpsScale = fps / 60;
    const crfFactor = Math.pow(2, (18 - Number(crf || 18)) / 6);
    const targetBitrate = Math.round(Math.max(10_000_000, Math.min(65_000_000, 40_000_000 * pixelScale * fpsScale * crfFactor)));
    const codecs = ['avc1.64002A', 'avc1.640028', 'avc1.4D402A', 'avc1.42E028'];

    for (const codec of codecs) {
      const cfg = {
        codec,
        width,
        height,
        bitrate: targetBitrate,
        framerate: fps,
        hardwareAcceleration: 'prefer-hardware',
        latencyMode: 'realtime',
        bitrateMode: 'variable',
        avc: { format: 'annexb' },
      };
      try {
        const sup = await VideoEncoder.isConfigSupported(cfg);
        if (!sup?.supported) continue;
        const enc = new VideoEncoder({
          output: () => { },
          error: (err) => {
            webCodecsError = err || new Error('WebCodecs VideoEncoder error');
          },
        });
        enc.configure(sup.config || cfg);
        // Smoke-test 1 blank frame so drivers that fail lazily on first encode fall back cleanly
        const testVf = new VideoFrame(canvas, { timestamp: 0, duration: Math.round(1_000_000 / fps) });
        try {
          enc.encode(testVf, { keyFrame: true });
        } finally {
          testVf.close();
        }
        await enc.flush();
        if (webCodecsError || enc.state !== 'configured') {
          try { enc.close(); } catch { }
          webCodecsError = null;
          continue;
        }
        enc.close();

        // Re-create clean encoder for real stream (no dummy frame in output)
        pendingChunkSend = Promise.resolve();
        const realEnc = new VideoEncoder({
          output: (chunk) => {
            const buf = new Uint8Array(chunk.byteLength);
            chunk.copyTo(buf);
            pendingChunkSend = pendingChunkSend.then(() => bridge.sendVideoChunk(buf));
          },
          error: (err) => {
            webCodecsError = err || new Error('WebCodecs VideoEncoder error');
          },
        });
        realEnc.configure(sup.config || cfg);
        videoEncoder = realEnc;
        return true;
      } catch {
        webCodecsError = null;
      }
    }
    return false;
  };

  const usingWebCodecs = await initWebCodecs();
  bridge.notifyEncoderMode?.(usingWebCodecs ? 'webcodecs' : 'ffmpeg-pipe');

  const boardShiftX = !singleplayer ? -Math.round(width * 0.0025) : 0;
  const centerGameplayStage = () => {
    if (!boardShiftX || !native.app?.stage?.children) return;
    const ch = native.app.stage.children;
    const bgIdx = ch.findIndex((c) => c?.name === 'bgContainer');
    const startIdx = bgIdx >= 0 ? bgIdx + 1 : 3;
    for (let k = startIdx; k < ch.length; k++) {
      if (ch[k]) ch[k].x = boardShiftX;
    }
    if (native.foreground?.stage) {
      native.foreground.stage.x = boardShiftX;
    }
  };

  const emitFrame = async ({ forceKeyFrame = false } = {}) => {
    if (videoEncoder && !webCodecsError) {
      while (videoEncoder.encodeQueueSize > 8) {
        await window.__timeline.yield();
      }
      const vf = new VideoFrame(canvas, {
        timestamp: Math.round((encodedCount * 1_000_000) / fps),
        duration: Math.round(1_000_000 / fps),
      });
      try {
        videoEncoder.encode(vf, { keyFrame: forceKeyFrame || encodedCount % (fps * 2) === 0 });
      } finally {
        vf.close();
      }
      if (webCodecsError) throw webCodecsError;
    } else {
      if (pendingRawFrames.length >= 4) await pendingRawFrames.shift();
      const imgData = ctx.getImageData(0, 0, width, height);
      pendingRawFrames.push(bridge.sendRawFrame(new Uint8Array(imgData.data.buffer)));
    }
    encodedCount++;
  };

  // Lightweight 320x180 preview canvas for real-time Media Encoder-style monitor
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = 320;
  previewCanvas.height = 180;
  const previewCtx = previewCanvas.getContext('2d', { alpha: false });

  const dataReplayEl = document.getElementById('data_replay');
  const font = dataReplayEl ? getComputedStyle(dataReplayEl).fontFamily : 'sans-serif';

  const drawMatchScoreboard = ({ s1, s2, flashSide = 0, flashElapsedSec = 999, offsetY = 0, alpha = 1 }) => {
    if (alpha <= 0.005) return;
    const cx = width / 2;
    const scale = height / 1080;
    const titleY = Math.round(24 * scale);
    const boxW = Math.round(44 * scale);
    const boxH = Math.round(46 * scale);
    const boxY = Math.round(32 * scale);
    const gapHalf = Math.round(14 * scale);
    const barW = Math.round(210 * scale);
    const flash =
      flashSide && flashElapsedSec >= 0 && flashElapsedSec < 1.2
        ? Math.pow(1 - flashElapsedSec / 1.2, 1.5)
        : 0;
    const f1 = flashSide === 1 ? flash : 0;
    const f2 = flashSide === 2 ? flash : 0;

    ctx.save();
    ctx.globalAlpha = alpha;
    if (offsetY) ctx.translate(0, offsetY);
    ctx.textBaseline = 'middle';

    // Title: e.g. TETRA LEAGUE FT5
    ctx.textAlign = 'center';
    ctx.font = `bold ${Math.round(16 * scale)}px ${font}`;
    ctx.fillStyle = 'rgba(0,0,0,0.75)';
    ctx.fillText(scoreboard.title, cx + 1, titleY + 1);
    ctx.fillStyle = '#d1d5db';
    ctx.fillText(scoreboard.title, cx, titleY);

    // Left gradient bar (blue)
    const leftGrad = ctx.createLinearGradient(cx - gapHalf - boxW - barW, 0, cx - gapHalf - boxW, 0);
    leftGrad.addColorStop(0, `rgba(59, 130, 246, ${(0.35 * f1).toFixed(3)})`);
    leftGrad.addColorStop(
      1,
      `rgba(${Math.round(10 + 49 * f1)}, ${Math.round(25 + 105 * f1)}, ${Math.round(62 + 184 * f1)}, ${(0.85 + 0.13 * f1).toFixed(3)})`
    );
    ctx.fillStyle = leftGrad;
    ctx.fillRect(cx - gapHalf - boxW - barW, boxY + 4 * scale, barW, boxH - 8 * scale);

    // Right gradient bar (red)
    const rightGrad = ctx.createLinearGradient(cx + gapHalf + boxW, 0, cx + gapHalf + boxW + barW, 0);
    rightGrad.addColorStop(
      0,
      `rgba(${Math.round(62 + 177 * f2)}, ${Math.round(12 + 56 * f2)}, ${Math.round(12 + 56 * f2)}, ${(0.85 + 0.13 * f2).toFixed(3)})`
    );
    rightGrad.addColorStop(1, `rgba(239, 68, 68, ${(0.35 * f2).toFixed(3)})`);
    ctx.fillStyle = rightGrad;
    ctx.fillRect(cx + gapHalf + boxW, boxY + 4 * scale, barW, boxH - 8 * scale);

    // Player 1 name (blue)
    ctx.save();
    if (f1 > 0.01) {
      ctx.shadowColor = '#93c5fd';
      ctx.shadowBlur = 14 * scale * f1;
    }
    ctx.textAlign = 'right';
    ctx.font = `bold ${Math.round(18 * scale)}px ${font}`;
    ctx.fillStyle = f1 > 0.01 ? `rgb(${Math.round(59 + 196 * f1)}, ${Math.round(130 + 125 * f1)}, 255)` : '#3b82f6';
    ctx.fillText(scoreboard.p1Name, cx - gapHalf - boxW - 12 * scale, boxY + boxH / 2);
    ctx.restore();

    // Player 2 name (red)
    ctx.save();
    if (f2 > 0.01) {
      ctx.shadowColor = '#fca5a5';
      ctx.shadowBlur = 14 * scale * f2;
    }
    ctx.textAlign = 'left';
    ctx.font = `bold ${Math.round(18 * scale)}px ${font}`;
    ctx.fillStyle = f2 > 0.01 ? `rgb(255, ${Math.round(68 + 187 * f2)}, ${Math.round(68 + 187 * f2)})` : '#ef4444';
    ctx.fillText(scoreboard.p2Name, cx + gapHalf + boxW + 12 * scale, boxY + boxH / 2);
    ctx.restore();

    // Score boxes
    const radius = Math.round(5 * scale);
    const drawScoreBox = (x, score, baseRgb, glowHex, borderRgb, f) => {
      const pop = 1 + 0.08 * f;
      const bw = boxW * pop;
      const bh = boxH * pop;
      const bx = x + (boxW - bw) / 2;
      const by = boxY + (boxH - bh) / 2;
      ctx.save();
      if (f > 0.01) {
        ctx.shadowColor = glowHex;
        ctx.shadowBlur = 24 * scale * f;
      }
      ctx.fillStyle = `rgb(${Math.round(baseRgb[0] + (255 - baseRgb[0]) * 0.55 * f)}, ${Math.round(baseRgb[1] + (255 - baseRgb[1]) * 0.55 * f)}, ${Math.round(baseRgb[2] + (255 - baseRgb[2]) * 0.55 * f)})`;
      ctx.beginPath();
      ctx.roundRect(bx, by, bw, bh, radius);
      ctx.fill();
      if (f > 0.01) {
        ctx.lineWidth = Math.max(1, 2 * scale);
        ctx.strokeStyle = `rgba(${borderRgb[0]}, ${borderRgb[1]}, ${borderRgb[2]}, ${f.toFixed(3)})`;
        ctx.stroke();
      }
      ctx.restore();

      ctx.textAlign = 'center';
      ctx.fillStyle = '#ffffff';
      ctx.font = `bold ${Math.round(30 * scale)}px ${font}`;
      ctx.fillText(String(score), x + boxW / 2, boxY + boxH / 2 + 1 * scale);
    };

    drawScoreBox(cx - gapHalf - boxW, s1, [21, 66, 158], '#60a5fa', [191, 219, 254], f1);
    drawScoreBox(cx + gapHalf, s2, [153, 27, 27], '#f87171', [254, 202, 202], f2);

    ctx.textAlign = 'center';
    ctx.fillStyle = '#9ca3af';
    ctx.font = `bold ${Math.round(22 * scale)}px ${font}`;
    ctx.fillText('-', cx, boxY + boxH / 2);
    ctx.restore();
  };

  // 4. Simulation & Frame Capture Loop across all selected rounds
  const maxFramesPerRound = Math.ceil(maxSeconds * fps);
  const roundRanges = [];
  const wallStart = window.__timeline.wallNow();

  let encodedCount = 0;
  let totalSimFrames = 0;
  let finishedAll = true;

  for (let rIdx = 0; rIdx < targetRounds.length; rIdx++) {
    const roundNum = targetRounds[rIdx];

    if (!singleplayer) {
      let roundBtn = null;
      for (let w = 0; w < 120; w++) {
        const btns = document.querySelectorAll('#multilog .multilog_result');
        const candidate = btns[roundNum - 1];
        if (candidate && candidate.offsetParent !== null) {
          roundBtn = candidate;
          break;
        }
        window.__timeline.step(1000 / 60);
        await Promise.resolve();
      }
      if (!roundBtn) {
        throw new Error(`Could not find replay button for round ${roundNum}.`);
      }
      roundBtn.click();
    } else {
      startEl.click();
    }

    // Step only until the replay view opens (#replay is visible), BEFORE the countdown plays
    for (let i = 0; i < 120; i++) {
      window.__timeline.step(1000 / 60);
      await Promise.resolve();
      const replayEl = document.getElementById('replay');
      if (replayEl && !replayEl.classList.contains('hidden')) break;
    }

    // Wait for any BGM decoding jobs for this round
    if (window.__offlineBgmJobs?.size) {
      await Promise.allSettled([...window.__offlineBgmJobs]);
    }

    // Wait for initial Zenith background textures to finish loading/decoding before capturing Frame 1
    if (window.__zenithPres?._panelSoil?.root?._hasUnloadedTextures) {
      const texDeadline = window.__timeline.wallNow() + 15000;
      while (
        window.__zenithPres?._panelSoil?.root?._hasUnloadedTextures &&
        window.__timeline.wallNow() < texDeadline
      ) {
        await window.__timeline.yield();
      }
    }

    if (!pixiDetached) {
      native.app.ticker.remove(native.app.render, native.app);
      native.app.renderer.clearBeforeRender = true;
      if (native.foreground?.renderer) {
        native.foreground.renderer.clearBeforeRender = true;
      }
      pixiDetached = true;
    }

    const roundStartFrame = encodedCount;
    const audioStartSec = window.__timeline.seconds;
    let started = false;
    let roundFinished = false;
    let simulationSteps = 0;

    for (let i = 0; i < maxFramesPerRound; i++) {
      // Simulate game at fixed 60 Hz
      const targetStep = Math.round(((i + 1) * 60) / fps);
      while (simulationSteps < targetStep) {
        window.__timeline.step(1000 / 60);
        simulationSteps++;
        totalSimFrames++;
      }

      const games = singleplayer ? null : native.games;
      const rt = document.getElementById('replaytools');
      const replayEl = document.getElementById('replay');
      if (
        (!rt || !rt.classList.contains('hidden')) &&
        ((games && games.length > 0) || (rt && !rt.classList.contains('disabled')))
      ) {
        started = true;
      }

      if (started && ((rt && rt.classList.contains('hidden')) || (replayEl && replayEl.classList.contains('hidden')))) {
        roundFinished = true;
        break;
      }

      if (!singleplayer && started && dataReplayEl) {
        const curSpans = [...dataReplayEl.querySelectorAll(':scope > span')].map((el) => el.textContent);
        const curRound = Number(curSpans[2] || dataReplayEl.textContent?.match(/round\s+(\d+)/i)?.[1] || roundNum);
        if (curRound !== roundNum) {
          roundFinished = true;
          break;
        }
      }

      // Let microtasks settle deterministically and wait for any newly triggered BGM fetch/decode
      for (let s = 0; s < 2; s++) await Promise.resolve();
      if (window.__offlineBgmJobs?.size) {
        await Promise.allSettled([...window.__offlineBgmJobs]);
      }

      if (window.__zenithPres?._panelSoil?.darkover) {
        window.__zenithPres._panelSoil.darkover.alpha = 0;
      }
      if (bgOpacity < 100 && native.app.stage?.children?.length > 0) {
        native.app.stage.children[0].alpha = Math.max(0, Math.min(1, bgOpacity / 100));
      }

      // Render Pixi stage to WebGL canvas synchronously (with clearBeforeRender = true)
      centerGameplayStage();
      native.app.renderer.clear();
      native.app.renderer.render(native.app.stage);

      if (bgOpacity < 100) {
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);
      }
      if (window.__zenithPres) {
        ctx.save();
        ctx.filter = 'brightness(1.32)';
      }
      ctx.drawImage(
        native.app.view,
        0,
        0,
        native.app.view.width,
        native.app.view.height,
        0,
        0,
        width,
        height
      );
      if (window.__zenithPres) {
        ctx.restore();
      }
      if (native.foreground?.view && native.foreground.view.width > 0) {
        native.foreground.renderer.clear();
        native.foreground.renderer.render(native.foreground.stage);
        ctx.drawImage(
          native.foreground.view,
          0,
          0,
          native.foreground.view.width,
          native.foreground.view.height,
          0,
          0,
          width,
          height
        );
      }

      if (showScoreboard && scoreboard && !singleplayer) {
        const prevScores = roundNum >= 2 ? scoreboard.perRound?.[roundNum - 2] : null;
        const scores = scoreboard.perRound?.[roundNum - 1] || { s1: 0, s2: 0 };
        const scoredSide = prevScores ? (scores.s1 > prevScores.s1 ? 1 : scores.s2 > prevScores.s2 ? 2 : 0) : 0;
        drawMatchScoreboard({
          s1: scores.s1,
          s2: scores.s2,
          flashSide: scoredSide,
          flashElapsedSec: i / fps,
        });
      }

      if (showHeader) {
        const spans = dataReplayEl
          ? [...dataReplayEl.querySelectorAll(':scope > span')].map((el) => el.textContent)
          : [];
        const label = singleplayer
          ? spans.filter(Boolean).join(' · ')
          : `${spans[0] || ''} VS ${spans[1] || ''} · ROUND ${roundNum} / ${roundCount}`;
        ctx.fillStyle = '#080808dd';
        ctx.fillRect(0, 0, width, height * 0.055);
        ctx.fillStyle = '#ff8a00';
        ctx.font = `bold ${Math.round(height * 0.028)}px ${font}`;
        ctx.fillText('TETR.IO', width * 0.02, height * 0.038);
        ctx.fillStyle = '#ffffff';
        ctx.font = `${Math.round(height * 0.024)}px ${font}`;
        ctx.fillText(label, width * 0.13, height * 0.036);
      }

      // Opening player profile card overlay (Round 1: 0.45s -> 4.45s, 4s duration after fade-in)
      const profSec = i / fps;
      if (rIdx === 0 && profSec >= 0.45 && profSec <= 4.45 && loadedProfiles.some(Boolean)) {
        const easeOut = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
        let alpha = 1;
        let slideFrac = 0;
        if (profSec < 0.8) {
          const u = easeOut((profSec - 0.45) / 0.35);
          alpha = u;
          slideFrac = 1 - u;
        } else if (profSec > 4.1) {
          const u = easeOut((profSec - 4.1) / 0.35);
          alpha = 1 - u;
          slideFrac = u;
        }

        const scale = height / 1080;
        const isTwo = !singleplayer && loadedProfiles[1];
        const maxW = Math.round((isTwo ? 640 : 740) * scale);
        const maxH = Math.round((isTwo ? 380 : 420) * scale);
        const marginX = Math.round(32 * scale);

        const drawProfileCard = (prof, side) => {
          if (!prof || !prof.cardImg) return;
          const imgW = prof.cardImg.naturalWidth || prof.cardImg.width || maxW;
          const imgH = prof.cardImg.naturalHeight || prof.cardImg.height || Math.round(maxW * 0.45);
          const fit = Math.min(maxW / imgW, maxH / imgH);
          const drawW = Math.round(imgW * fit);
          const drawH = Math.round(imgH * fit);
          const cardY = Math.round(height - drawH - 28 * scale);
          const isRight = side === 1;
          const baseX = isTwo
            ? (isRight ? width - marginX - drawW : marginX)
            : Math.round((width - drawW) / 2);
          const offsetX = isTwo
            ? (isRight ? 1 : -1) * Math.round(70 * scale * slideFrac)
            : 0;
          const offsetY = isTwo ? 0 : Math.round(50 * scale * slideFrac);

          ctx.save();
          ctx.globalAlpha = alpha;
          ctx.drawImage(prof.cardImg, baseX + offsetX, cardY + offsetY, drawW, drawH);
          ctx.restore();
        };

        drawProfileCard(loadedProfiles[0], 0);
        if (isTwo) {
          drawProfileCard(loadedProfiles[1], 1);
        }
      }

      // Fade in at the start of the video (Round 1: 0s -> 0.45s)
      if (rIdx === 0) {
        const fadeSec = i / fps;
        if (fadeSec < 0.45) {
          const alpha = 1 - Math.pow(Math.min(1, fadeSec / 0.45), 0.7);
          if (alpha > 0.005) {
            ctx.fillStyle = `rgba(0, 0, 0, ${alpha.toFixed(3)})`;
            ctx.fillRect(0, 0, width, height);
          }
        }
      }

      await emitFrame();

      const previewInterval = Math.max(10, Math.round(fps / 4));
      if (i % previewInterval === 0) {
        const elapsedWall = (window.__timeline.wallNow() - wallStart) / 1000;
        const renderedSec = encodedCount / fps;
        previewCtx.drawImage(canvas, 0, 0, 320, 180);
        const previewDataUrl = previewCanvas.toDataURL('image/jpeg', 0.65);
        bridge.sendProgress({
          stage: `Rendering round ${roundNum}/${roundCount} (${renderedSec.toFixed(1)}s)`,
          progress: Math.min(0.88, 0.08 + 0.8 * ((rIdx + 0.5) / targetRounds.length)),
          renderedSeconds: renderedSec,
          frame: encodedCount,
          speed: elapsedWall > 0.1 ? renderedSec / elapsedWall : 0,
          round: roundNum,
          totalRounds: roundCount,
          previewDataUrl,
        });
        await window.__timeline.yield();
      }
    }

    const audioEndSec = window.__timeline.seconds;
    roundRanges.push({
      round: roundNum,
      startFrame: roundStartFrame,
      endFrame: encodedCount,
      audioStartSec,
      audioEndSec,
    });
    if (!roundFinished) finishedAll = false;

    // Play TETR.IO's built-in victory SFX + render TETR.IO's exact #victory CSS @keyframes animation
    const isFinalRound = rIdx === targetRounds.length - 1 && (singleplayer || roundNum === roundCount);
    let deferredResultBgm = null;
    if (isFinalRound && !singleplayer && scoreboard?.final) {
      const finalInfo = scoreboard.final;
      const origBgmPlaySmoothly = native.audio?.BgmPlaySmoothly;
      if (native.audio && typeof origBgmPlaySmoothly === 'function') {
        native.audio.BgmPlaySmoothly = (track) => {
          deferredResultBgm = track;
        };
      }
      try {
        native.audio?.BgmFadeOut?.(0.5);
        native.audio?.SePlay?.('victory');
      } catch { }

      const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
      const easeOut = (t) => 1 - Math.pow(1 - t, 2);
      const sampleKeyframes = (p, frames, easeFn) => {
        if (p <= frames[0].p) return frames[0];
        const last = frames[frames.length - 1];
        if (p >= last.p) return last;
        for (let i = 0; i < frames.length - 1; i++) {
          const a = frames[i];
          const b = frames[i + 1];
          if (p >= a.p && p <= b.p) {
            const u = easeFn((p - a.p) / (b.p - a.p));
            const out = {};
            for (const k of Object.keys(a)) {
              if (k !== 'p') out[k] = a[k] + (b[k] - a[k]) * u;
            }
            return out;
          }
        }
        return last;
      };

      const kfVictory = [
        { p: 0, opacity: 0 },
        { p: 0.05, opacity: 1 },
        { p: 0.9, opacity: 1 },
        { p: 1, opacity: 0 },
      ];
      const kfHeader = [
        { p: 0, tx: 96, br: 1 },
        { p: 0.2, tx: 6, br: 1 },
        { p: 0.25, tx: 5, br: 2 },
        { p: 0.9, tx: 3, br: 1 },
        { p: 1, tx: -54, br: 1 },
      ];
      const kfShine = [
        { p: 0, scaleY: 0.5, opacity: 0 },
        { p: 0.05, scaleY: 1, opacity: 1 },
        { p: 0.9, scaleY: 1.5, opacity: 1 },
        { p: 1, scaleY: 2.5, opacity: 1 },
      ];
      const kfRadial = [
        { p: 0, scale: 1, opacity: 0 },
        { p: 0.1, scale: 1, opacity: 1 },
        { p: 1, scale: 1.5, opacity: 0 },
      ];
      const kfVictor = [
        { p: 0, tx: 92, br: 1 },
        { p: 0.05, tx: 2, br: 2 },
        { p: 0.1, tx: 1.75, br: 1.1 },
        { p: 0.9, tx: -1, br: 1 },
        { p: 1, tx: -58, br: 1 },
      ];
      const kfSub = [
        { p: 0, tx: 108, br: 1 },
        { p: 0.05, tx: 1, br: 2 },
        { p: 0.9, tx: -1, br: 1 },
        { p: 1, tx: -42, br: 1 },
      ];

      const victoryFrames = Math.round(fps * 5.0);
      const vw = width / 100;
      const vh = height / 100;
      const maxRadius = Math.hypot(width, height) / 2;
      let victorySimSteps = 0;

      for (let vf = 0; vf < victoryFrames; vf++) {
        const targetStep = Math.round(((vf + 1) * 60) / fps);
        while (victorySimSteps < targetStep) {
          window.__timeline.step(1000 / 60);
          victorySimSteps++;
        }
        for (let s = 0; s < 4; s++) await Promise.resolve();
        if (window.__offlineBgmJobs?.size) {
          await Promise.allSettled([...window.__offlineBgmJobs]);
        }

        // Keep TETR.IO's Pixi stage animating underneath
        if (bgOpacity < 100 && native.app.stage?.children?.length > 0) {
          native.app.stage.children[0].alpha = Math.max(0, Math.min(1, bgOpacity / 100));
        }
        centerGameplayStage();
        native.app.renderer.clear();
        native.app.renderer.render(native.app.stage);
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(native.app.view, 0, 0, native.app.view.width, native.app.view.height, 0, 0, width, height);
        if (native.foreground?.view && native.foreground.view.width > 0) {
          native.foreground.renderer.clear();
          native.foreground.renderer.render(native.foreground.stage);
          ctx.drawImage(native.foreground.view, 0, 0, native.foreground.view.width, native.foreground.view.height, 0, 0, width, height);
        }

        const tSec = vf / fps;
        const vState = sampleKeyframes(tSec / 5.0, kfVictory, easeInOut);

        ctx.save();
        // #victory backdrop (#0008)
        ctx.fillStyle = `rgba(0, 0, 0, ${(0.533 * vState.opacity).toFixed(4)})`;
        ctx.fillRect(0, 0, width, height);

        // #victory_radial (4s 1s VC_radial linear both)
        if (tSec >= 1.0) {
          const rad = sampleKeyframes((tSec - 1.0) / 4.0, kfRadial, (t) => t);
          const radAlpha = rad.opacity * vState.opacity;
          if (radAlpha > 0.001) {
            ctx.save();
            ctx.strokeStyle = `rgba(255, 255, 255, ${(0.024 * radAlpha).toFixed(4)})`;
            const ringStep = 20 * rad.scale;
            ctx.lineWidth = 10 * rad.scale;
            for (let r = 15 * rad.scale; r < maxRadius; r += ringStep) {
              ctx.beginPath();
              ctx.arc(50 * vw, 50 * vh, r, 0, Math.PI * 2);
              ctx.stroke();
            }
            ctx.restore();
          }

          // #victory_shine (4s 1s VC_shine ease-in-out both)
          const shine = sampleKeyframes((tSec - 1.0) / 4.0, kfShine, easeInOut);
          const shineAlpha = shine.opacity * vState.opacity;
          if (shineAlpha > 0.001) {
            ctx.save();
            ctx.globalAlpha = shineAlpha;
            const shineH = 18 * vw * shine.scaleY;
            const shineTop = 50 * vh - shineH / 2;
            const shineGrad = ctx.createLinearGradient(0, shineTop, 0, shineTop + shineH);
            shineGrad.addColorStop(0, 'rgba(255, 221, 0, 0)');
            shineGrad.addColorStop(0.5, 'rgba(255, 221, 0, 0.133)');
            shineGrad.addColorStop(1, 'rgba(255, 221, 0, 0)');
            ctx.fillStyle = shineGrad;
            ctx.fillRect(0, shineTop, width, shineH);
            ctx.restore();
          }

          // #victory_victor (4s 1s VC_victor ease-in-out both)
          const vic = sampleKeyframes((tSec - 1.0) / 4.0, kfVictor, easeInOut);
          ctx.save();
          ctx.globalAlpha = vState.opacity;
          if (vic.br > 1.01) ctx.filter = `brightness(${vic.br.toFixed(2)})`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'top';
          ctx.font = `900 ${Math.round(8 * vw)}px ${font}`;
          ctx.shadowColor = '#ffff00';
          ctx.shadowBlur = 1.0 * vw;
          ctx.fillStyle = '#ffaa00';
          const victorX = 50 * vw + vic.tx * vw;
          const victorY = 50 * vh - 3.5 * vw;
          ctx.fillText(finalInfo.winner, victorX, victorY);
          ctx.lineWidth = Math.max(1, 0.08 * vw);
          ctx.strokeStyle = '#ffff00';
          ctx.strokeText(finalInfo.winner, victorX, victorY);
          ctx.restore();
        }

        // #victory_header (5s VC_header ease-out both)
        const hdr = sampleKeyframes(tSec / 5.0, kfHeader, easeOut);
        ctx.save();
        ctx.globalAlpha = vState.opacity;
        if (hdr.br > 1.01) ctx.filter = `brightness(${hdr.br.toFixed(2)})`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.font = `900 ${Math.round(4 * vw)}px ${font}`;
        ctx.shadowColor = '#ffffff';
        ctx.shadowBlur = 8;
        ctx.fillStyle = '#ffffff';
        ctx.fillText('WINNER!', (8 + hdr.tx) * vw, 50 * vh - 9 * vw);
        ctx.restore();

        // #victory_sub (3s 2s VC_sub ease-in-out both)
        if (tSec >= 2.0) {
          const sub = sampleKeyframes((tSec - 2.0) / 3.0, kfSub, easeInOut);
          ctx.save();
          ctx.globalAlpha = vState.opacity;
          if (sub.br > 1.01) ctx.filter = `brightness(${sub.br.toFixed(2)})`;
          ctx.textAlign = 'right';
          ctx.textBaseline = 'top';
          ctx.font = `900 ${Math.round(2.5 * vw)}px ${font}`;
          ctx.shadowColor = '#ffffff';
          ctx.shadowBlur = 8;
          ctx.fillStyle = '#ffffff';
          ctx.fillText(scoreboard.title, (92 + sub.tx) * vw, 50 * vh + 5 * vw);
          ctx.restore();
        }

        ctx.restore();

        if (showScoreboard && scoreboard && !singleplayer && scoreboard.final && tSec < 0.75) {
          const slideU = easeOut(tSec / 0.75);
          const scale = height / 1080;
          drawMatchScoreboard({
            s1: scoreboard.final.s1,
            s2: scoreboard.final.s2,
            flashSide: scoreboard.final.winnerSide,
            flashElapsedSec: tSec,
            offsetY: -100 * scale * slideU,
            alpha: 1 - slideU,
          });
        }

        await emitFrame({ forceKeyFrame: vf === 0 });

        if (vf % Math.max(10, Math.round(fps / 4)) === 0) {
          previewCtx.drawImage(canvas, 0, 0, 320, 180);
          bridge.sendProgress({
            stage: `Rendering TETR.IO Winner Screen (${((vf + 1) / fps).toFixed(1)}s)`,
            progress: 0.89,
            renderedSeconds: encodedCount / fps,
            frame: encodedCount,
            round: roundNum,
            totalRounds: roundCount,
            previewDataUrl: previewCanvas.toDataURL('image/jpeg', 0.65),
          });
          await window.__timeline.yield();
        }
      }
      roundRanges[roundRanges.length - 1].endFrame = encodedCount;
      roundRanges[roundRanges.length - 1].audioEndSec = window.__timeline.seconds;
      if (native.audio && typeof origBgmPlaySmoothly === 'function') {
        native.audio.BgmPlaySmoothly = origBgmPlaySmoothly;
      }
    }

    // Render TETR.IO #results screen (populated by engine DOM) with right-to-left slide animation
    if (isFinalRound) {
      if (window.__zenithPres) {
        window.__zenithPres.primary = null;
        try {
          native.audio?.BgmDynSetParam?.('state', 0);
        } catch { }
      }
      try {
        native.audio?.SePlay?.('showscore');
        if (deferredResultBgm) {
          native.audio?.BgmPlaySmoothly?.(deferredResultBgm);
        }
      } catch { }

      let nativeResultImg = null;
      let fullResultImg = null;
      let resultRoundsTop = 0;
      let resultFooterH = 0;
      let fullFooterH = 0;
      const targetResultId = singleplayer ? 'results' : 'multilogview';
      // Step virtual clock ~0.7s so TETR.IO's on("end") timeout populates & opens #results / #multilogview
      for (let w = 0; w < 50; w++) {
        window.__timeline.step(1000 / 60);
        for (let s = 0; s < 4; s++) await Promise.resolve();
        if (window.__offlineBgmJobs?.size) {
          await Promise.allSettled([...window.__offlineBgmJobs]);
        }
        const resEl = document.getElementById(targetResultId);
        if (resEl && !resEl.classList.contains('hidden')) break;
      }
      const resEl = document.getElementById(targetResultId);
      if (resEl) {
        const footerEl = document.getElementById('footer');
        let footerHtml = '';
        if (footerEl) {
          const footerClone = footerEl.cloneNode(true);
          footerClone.classList.remove('hidden', 'thidden');
          footerHtml = footerClone.outerHTML;
        }
        const headHtml = [...document.querySelectorAll('head link[rel="stylesheet"], head style')]
          .map((el) => el.outerHTML)
          .join('\n');
        const bodyDataAttrs = [...document.body.attributes]
          .filter((a) => a.name.startsWith('data-'))
          .map((a) => `${a.name}="${String(a.value).replace(/"/g, '&quot;')}"`)
          .join(' ');
        const htmlClass = document.documentElement.className;
        const htmlStyle = document.documentElement.getAttribute('style') || '';
        const bodyClass = document.body.className;
        const bodyStyle = document.body.getAttribute('style') || '';

        const captureRes = async (elToCapture, extra = {}) => {
          const clone = elToCapture.cloneNode(true);
          clone.classList.remove('hidden', 'thidden');
          return bridge.capturePage({
            headHtml,
            htmlClass,
            htmlStyle,
            bodyClass,
            bodyStyle,
            bodyDataAttrs,
            resultsHtml: clone.outerHTML,
            footerHtml,
            ...extra,
          });
        };

        const loadImg = (url) =>
          url
            ? new Promise((resolve) => {
              const im = new Image();
              im.onload = () => resolve(im);
              im.onerror = () => resolve(null);
              im.src = url;
            })
            : Promise.resolve(null);

        const assembleCaptured = async (cap) => {
          const url = typeof cap === 'string' ? cap : cap?.dataUrl;
          const baseImg = await loadImg(url);
          if (!baseImg || typeof cap !== 'object' || !Array.isArray(cap?.extraSlices) || cap.extraSlices.length === 0) {
            return baseImg;
          }
          const natScale = baseImg.width / width;
          const fullPxH = Math.max(baseImg.height, Math.round((Number(cap.targetH) || height) * natScale));
          const stitched = document.createElement('canvas');
          stitched.width = baseImg.width;
          stitched.height = fullPxH;
          const sctx = stitched.getContext('2d');
          const fPx = Math.round((Number(cap.footerH) || 0) * natScale);
          const baseBodyH = Math.max(1, baseImg.height - fPx);
          sctx.drawImage(baseImg, 0, 0, baseImg.width, baseBodyH, 0, 0, baseImg.width, baseBodyH);
          for (const sl of cap.extraSlices) {
            const simg = await loadImg(sl.dataUrl);
            if (!simg) continue;
            const dy = Math.round(sl.offset * natScale);
            const drawH = Math.min(simg.height, fullPxH - fPx - dy);
            if (drawH > 0) {
              sctx.clearRect(0, dy, stitched.width, drawH);
              sctx.drawImage(simg, 0, 0, simg.width, drawH, 0, dy, stitched.width, drawH);
            }
          }
          if (fPx > 0) {
            sctx.drawImage(baseImg, 0, baseImg.height - fPx, baseImg.width, fPx, 0, fullPxH - fPx, stitched.width, fPx);
          }
          return stitched;
        };

        const captured = await captureRes(resEl, { roundCount });
        resultRoundsTop = typeof captured === 'object' && captured ? Number(captured.roundsTop) || 0 : 0;
        resultFooterH = typeof captured === 'object' && captured ? Number(captured.footerH) || 0 : 0;
        const usedZoom = typeof captured === 'object' && captured ? Number(captured.usedZoom) || undefined : undefined;
        const topOffset = typeof captured === 'object' && captured ? Number(captured.topOffset) || 0 : 0;
        const rootFontPx = typeof captured === 'object' && captured ? Number(captured.rootFontPx) || undefined : undefined;
        const resFontPx = typeof captured === 'object' && captured ? Number(captured.resFontPx) || undefined : undefined;
        nativeResultImg = await assembleCaptured(captured);

        if (isZenith) {
          const fullBtn = document.getElementById('results_stats_set_full');
          const ovBtn = document.getElementById('results_stats_set_overview');
          const fullTbl = document.getElementById('results_stats_full');
          const ovTbl = document.getElementById('results_stats_overview');
          if (fullBtn) fullBtn.click();
          fullBtn?.classList.add('active');
          ovBtn?.classList.remove('active');
          fullTbl?.classList.remove('hidden');
          ovTbl?.classList.add('hidden');
          for (let s = 0; s < 4; s++) await Promise.resolve();
          const capturedFull = await captureRes(resEl, {
            isFullStats: true,
            forcedZoom: usedZoom,
            forcedTop: topOffset,
            forcedRootFontPx: rootFontPx,
            forcedResFontPx: resFontPx,
          });
          fullFooterH = typeof capturedFull === 'object' && capturedFull ? Number(capturedFull.footerH) || 0 : resultFooterH;
          fullResultImg = await assembleCaptured(capturedFull);
        }
      }

      const isZenithTabs = Boolean(isZenith && nativeResultImg && fullResultImg);
      const scale = height / 1080;
      const zenithFooterText = (document.getElementById('footer_text')?.textContent || '').trim().toUpperCase();
      const fH = isZenithTabs ? Math.round(36 * scale) : (fullFooterH > 0 && fullFooterH < height ? fullFooterH : 0);
      const fullImgScale = isZenithTabs ? (fullResultImg.width / width) : 1;
      const maxScrollY = isZenithTabs
        ? Math.max(0, Math.round(fullResultImg.height / fullImgScale) - (height - fH))
        : (nativeResultImg ? Math.max(0, Math.round(nativeResultImg.height / (nativeResultImg.width / width)) - height) : 0);
      const overviewDur = 2.5;
      const fullPreScrollDur = isZenithTabs ? 0.35 : 0;
      const scrollDur = isZenithTabs ? Math.max(4.0, Math.min(12.0, maxScrollY / 75)) : 0;
      const holdEndDur = isZenithTabs ? 2.0 : 0;
      const resultDurationSec = isZenithTabs
        ? overviewDur + fullPreScrollDur + scrollDur + holdEndDur
        : (maxScrollY > 0 ? Math.min(14.0, 8.5 + maxScrollY / 75) : 8.5);
      const fadeOutDur = 0.5;
      const resultFrames = Math.round(fps * (resultDurationSec + fadeOutDur));
      let bgmFadedOut = false;
      const cx = width / 2;
      let resultSimSteps = 0;

      // Read real engine-populated stats from TETR.IO's #results DOM for singleplayer (.ttr)
      const soloHeader = (document.getElementById('result_header')?.textContent || 'END RESULT').trim().toUpperCase();
      const soloBigScore = (document.getElementById('result_result')?.textContent || '').trim();
      const soloStats = [...document.querySelectorAll('#results_stats_overview tr')]
        .map((tr) => {
          const cells = tr.querySelectorAll('th, td');
          if (cells.length < 2) return null;
          return {
            label: (cells[0].textContent || '').trim().toUpperCase(),
            value: (cells[1].textContent || '').trim(),
          };
        })
        .filter((r) => r && r.label && r.value)
        .slice(0, 12);
      const handlingArr = (document.getElementById('handling_item_arr')?.textContent || '2').trim();
      const handlingDas = (document.getElementById('handling_item_das')?.textContent || '10').trim();
      const handlingSdf = (document.getElementById('handling_item_sdf')?.textContent || '6').trim();
      const replayFooter = (document.getElementById('replayid_results')?.textContent || '').trim().toUpperCase();

      const easeOutCubic = (t) => 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);

      const drawScrollerCard = (x, y, w, h) => {
        ctx.fillStyle = 'rgba(18, 35, 23, 0.88)';
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(128, 196, 142, 0.28)';
        ctx.lineWidth = Math.max(1, 1.5 * scale);
        ctx.strokeRect(x, y, w, h);
      };

      const drawBigScoreText = (text, centerX, centerY) => {
        const m = text.match(/^([^.\s]+)(\.[^A-Za-z\s]+)?(\s*[A-Za-z]+)?$/);
        if (!m) {
          ctx.font = `900 ${Math.round(86 * scale)}px ${font}`;
          ctx.fillStyle = '#d4f5da';
          ctx.fillText(text, centerX, centerY);
          return;
        }
        const mainPart = m[1] || '';
        const decPart = m[2] || '';
        const unitPart = m[3] || '';
        const fMain = `900 ${Math.round(88 * scale)}px ${font}`;
        const fDec = `900 ${Math.round(54 * scale)}px ${font}`;
        const fUnit = `900 ${Math.round(40 * scale)}px ${font}`;

        ctx.font = fMain;
        const wMain = ctx.measureText(mainPart).width;
        ctx.font = fDec;
        const wDec = decPart ? ctx.measureText(decPart).width : 0;
        ctx.font = fUnit;
        const wUnit = unitPart ? ctx.measureText(unitPart).width : 0;

        let curX = centerX - (wMain + wDec + wUnit) / 2;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        const baseY = centerY + 28 * scale;

        ctx.font = fMain;
        ctx.fillStyle = '#d4f5da';
        ctx.fillText(mainPart, curX, baseY);
        curX += wMain;

        if (decPart) {
          ctx.font = fDec;
          ctx.fillStyle = '#b4e3be';
          ctx.fillText(decPart, curX, baseY);
          curX += wDec;
        }
        if (unitPart) {
          ctx.font = fUnit;
          ctx.fillStyle = '#84b08e';
          ctx.fillText(unitPart, curX, baseY);
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
      };

      for (let rf = 0; rf < resultFrames; rf++) {
        const targetStep = Math.round(((rf + 1) * 60) / fps);
        while (resultSimSteps < targetStep) {
          window.__timeline.step(1000 / 60);
          resultSimSteps++;
        }
        for (let s = 0; s < 4; s++) await Promise.resolve();
        if (window.__offlineBgmJobs?.size) {
          await Promise.allSettled([...window.__offlineBgmJobs]);
        }

        if (bgOpacity < 100 && native.app.stage?.children?.length > 0) {
          native.app.stage.children[0].alpha = Math.max(0, Math.min(1, bgOpacity / 100));
        }
        native.app.renderer.clear();
        native.app.renderer.render(native.app.stage);
        ctx.fillStyle = '#000000';
        ctx.fillRect(0, 0, width, height);
        if (window.__zenithPres) {
          ctx.save();
          ctx.filter = 'brightness(1.32)';
        }
        ctx.drawImage(native.app.view, 0, 0, native.app.view.width, native.app.view.height, 0, 0, width, height);
        if (window.__zenithPres) ctx.restore();
        if (native.foreground?.view && native.foreground.view.width > 0) {
          native.foreground.renderer.clear();
          native.foreground.renderer.render(native.foreground.stage);
          ctx.drawImage(native.foreground.view, 0, 0, native.foreground.view.width, native.foreground.view.height, 0, 0, width, height);
        }

        const tSec = rf / fps;
        const slideProgress = easeOutCubic(tSec / 0.42);
        const slideOffsetX = (nativeResultImg ? width * 0.14 : width) * (1 - slideProgress);
        const bgAlpha = Math.min(1, tSec / 0.3);

        ctx.save();
        // Subtle backdrop so TETR.IO's live Pixi background stays visible like in the reference video
        ctx.fillStyle = nativeResultImg
          ? `rgba(0, 0, 0, ${(0.22 * bgAlpha).toFixed(3)})`
          : `rgba(6, 12, 8, ${(0.68 * bgAlpha).toFixed(3)})`;
        ctx.fillRect(0, 0, width, height);

        // Slide & fade #results in from right to left
        ctx.translate(slideOffsetX, 0);
        ctx.globalAlpha = easeOutCubic(tSec / 0.35);

        const blockW = Math.round(width * 0.7);
        const blockX = Math.round(cx - blockW / 2);

        if (isZenithTabs && tSec >= overviewDur) {
          const scrollStartSec = overviewDur + fullPreScrollDur;
          const sp = scrollDur > 0 ? Math.max(0, Math.min(1, (tSec - scrollStartSec) / scrollDur)) : 1;
          const easeScroll = sp < 0.5 ? 2 * sp * sp : 1 - Math.pow(-2 * sp + 2, 2) / 2;
          const scrollY = Math.round(maxScrollY * easeScroll);
          const srcScrollY = Math.round(scrollY * fullImgScale);
          const viewH = height - fH;
          const srcViewH = Math.round(viewH * fullImgScale);
          ctx.drawImage(fullResultImg, 0, srcScrollY, fullResultImg.width, srcViewH, 0, 0, width, viewH);
        } else if (nativeResultImg) {
          const natScale = nativeResultImg.width / width;
          let scrollY = 0;
          if (!isZenithTabs && maxScrollY > 0 && tSec > 0.85) {
            const scrollDur = Math.max(1.0, resultDurationSec - 1.55);
            const sp = Math.max(0, Math.min(1, (tSec - 0.85) / scrollDur));
            const easeScroll = sp < 0.5 ? 2 * sp * sp : 1 - Math.pow(-2 * sp + 2, 2) / 2;
            scrollY = Math.round(maxScrollY * easeScroll);
          }
          const footerH = resultFooterH > 0 && resultFooterH < height ? resultFooterH : 0;
          if (!isZenithTabs && resultRoundsTop > 0 && resultRoundsTop < height - footerH) {
            // Keep player score header fixed at top & #footer fixed at bottom, scroll only #multilog rounds
            const srcTop = Math.round(resultRoundsTop * natScale);
            const srcScroll = Math.round(scrollY * natScale);
            const viewH = height - resultRoundsTop - footerH;
            const srcViewH = Math.round(viewH * natScale);
            const srcFH = Math.round(footerH * natScale);
            ctx.drawImage(nativeResultImg, 0, 0, nativeResultImg.width, srcTop, 0, 0, width, resultRoundsTop);
            ctx.drawImage(nativeResultImg, 0, srcTop + srcScroll, nativeResultImg.width, srcViewH, 0, resultRoundsTop, width, viewH);
            if (footerH > 0) {
              ctx.drawImage(nativeResultImg, 0, nativeResultImg.height - srcFH, nativeResultImg.width, srcFH, 0, height - footerH, width, footerH);
            }
          } else if (!isZenithTabs && footerH > 0 && maxScrollY > 0) {
            const viewH = height - footerH;
            const srcScroll = Math.round(scrollY * natScale);
            const srcViewH = Math.round(viewH * natScale);
            const srcFH = Math.round(footerH * natScale);
            ctx.drawImage(nativeResultImg, 0, srcScroll, nativeResultImg.width, srcViewH, 0, 0, width, viewH);
            ctx.drawImage(nativeResultImg, 0, nativeResultImg.height - srcFH, nativeResultImg.width, srcFH, 0, height - footerH, width, footerH);
          } else {
            ctx.drawImage(nativeResultImg, 0, Math.round(scrollY * natScale), nativeResultImg.width, Math.round(height * natScale), 0, 0, width, height);
          }
        } else if (!singleplayer && scoreboard?.final) {
          const finalInfo = scoreboard.final;
          const topCardY = Math.round(70 * scale);
          const topCardH = Math.round(230 * scale);
          drawScrollerCard(blockX, topCardY, blockW, topCardH);

          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.font = `700 ${Math.round(24 * scale)}px ${font}`;
          ctx.fillStyle = '#b4dec0';
          ctx.fillText(scoreboard.title, blockX + 24 * scale, topCardY + 18 * scale);

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `900 ${Math.round(58 * scale)}px ${font}`;
          ctx.fillStyle = finalInfo.winnerSide === 1 ? '#60a5fa' : '#f87171';
          ctx.fillText(`WINNER: ${finalInfo.winner}`, cx, topCardY + 115 * scale);

          ctx.font = `900 ${Math.round(44 * scale)}px ${font}`;
          ctx.fillStyle = '#d4f5da';
          ctx.fillText(`${finalInfo.s1}  -  ${finalInfo.s2}`, cx, topCardY + 182 * scale);

          const statsY = topCardY + topCardH + Math.round(22 * scale);
          const statsH = Math.round(410 * scale);
          drawScrollerCard(blockX, statsY, blockW, statsH);

          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.font = `700 ${Math.round(24 * scale)}px ${font}`;
          ctx.fillStyle = '#b4dec0';
          ctx.fillText('MATCH STATS', blockX + 24 * scale, statsY + 18 * scale);

          const cardW = Math.round((blockW - 84 * scale) / 2);
          const cardH = Math.round(310 * scale);
          const cardY = statsY + Math.round(68 * scale);

          const drawPlayerCard = (x, name, score, stats, isWinner, accent) => {
            ctx.fillStyle = isWinner ? 'rgba(26, 48, 32, 0.92)' : 'rgba(14, 24, 18, 0.85)';
            ctx.strokeStyle = isWinner ? '#fbbf24' : 'rgba(128, 196, 142, 0.22)';
            ctx.lineWidth = isWinner ? 2.5 * scale : 1.2 * scale;
            ctx.fillRect(x, cardY, cardW, cardH);
            ctx.strokeRect(x, cardY, cardW, cardH);

            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            if (isWinner) {
              ctx.fillStyle = '#fbbf24';
              ctx.font = `700 ${Math.round(15 * scale)}px ${font}`;
              ctx.fillText('★ WINNER', x + cardW / 2, cardY + 28 * scale);
            }
            ctx.fillStyle = accent;
            ctx.font = `900 ${Math.round(32 * scale)}px ${font}`;
            ctx.fillText(name, x + cardW / 2, cardY + 72 * scale);

            ctx.fillStyle = '#ffffff';
            ctx.font = `900 ${Math.round(48 * scale)}px ${font}`;
            ctx.fillText(String(score), x + cardW / 2, cardY + 132 * scale);

            const rows = [
              ['APM', stats?.apm != null ? Number(stats.apm).toFixed(1) : '-'],
              ['PPS', stats?.pps != null ? Number(stats.pps).toFixed(2) : '-'],
              ['VS', stats?.vs != null ? Number(stats.vs).toFixed(1) : '-'],
            ];
            ctx.font = `600 ${Math.round(20 * scale)}px ${font}`;
            rows.forEach(([lbl, val], idx) => {
              const ry = cardY + (200 + idx * 36) * scale;
              ctx.textAlign = 'left';
              ctx.fillStyle = '#8cb594';
              ctx.fillText(lbl, x + 36 * scale, ry);
              ctx.textAlign = 'right';
              ctx.fillStyle = '#e6f7e9';
              ctx.fillText(val, x + cardW - 36 * scale, ry);
            });
          };

          drawPlayerCard(blockX + 24 * scale, scoreboard.p1Name, finalInfo.s1, finalInfo.p1Stats, finalInfo.winnerSide === 1, '#60a5fa');
          drawPlayerCard(blockX + 24 * scale + cardW + 36 * scale, scoreboard.p2Name, finalInfo.s2, finalInfo.p2Stats, finalInfo.winnerSide === 2, '#f87171');
        } else {
          // Singleplayer (.ttr: 40L / Blitz / QP2) exact #results 3-block layout
          const card1Y = Math.round(68 * scale);
          const card1H = Math.round(220 * scale);
          drawScrollerCard(blockX, card1Y, blockW, card1H);

          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.font = `700 ${Math.round(26 * scale)}px ${font}`;
          ctx.fillStyle = '#b4dec0';
          ctx.fillText(soloHeader, blockX + 24 * scale, card1Y + 18 * scale);

          if (soloBigScore) {
            drawBigScoreText(soloBigScore, cx, card1Y + 125 * scale);
          }

          // Card 2: STATS block with OVERVIEW | FULL tabs + key-value table
          const card2Y = card1Y + card1H + Math.round(18 * scale);
          const rowH = Math.round(33 * scale);
          const rowsCount = Math.max(1, soloStats.length);
          const card2H = Math.round(118 * scale + rowsCount * rowH + 16 * scale);
          drawScrollerCard(blockX, card2Y, blockW, card2H);

          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          ctx.font = `700 ${Math.round(26 * scale)}px ${font}`;
          ctx.fillStyle = '#b4dec0';
          ctx.fillText('STATS', blockX + 24 * scale, card2Y + 18 * scale);

          // OVERVIEW | FULL tab bar
          const tabY = card2Y + Math.round(60 * scale);
          const tabW = Math.round((blockW - 48 * scale) / 2);
          const tabH = Math.round(34 * scale);
          ctx.fillStyle = 'rgba(10, 20, 14, 0.85)';
          ctx.fillRect(blockX + 24 * scale, tabY, tabW, tabH);
          ctx.strokeStyle = 'rgba(140, 210, 155, 0.45)';
          ctx.lineWidth = Math.max(1, scale);
          ctx.strokeRect(blockX + 24 * scale, tabY, tabW, tabH);

          ctx.fillStyle = 'rgba(42, 74, 50, 0.55)';
          ctx.fillRect(blockX + 24 * scale + tabW, tabY, tabW, tabH);

          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = `700 ${Math.round(16 * scale)}px ${font}`;
          ctx.fillStyle = '#e6f7e9';
          ctx.fillText('OVERVIEW', blockX + 24 * scale + tabW / 2, tabY + tabH / 2);
          ctx.fillStyle = '#9ec4a6';
          ctx.fillText('FULL', blockX + 24 * scale + tabW * 1.5, tabY + tabH / 2);

          // Stats table rows
          const tableStartY = tabY + tabH + Math.round(18 * scale);
          ctx.font = `600 ${Math.round(18 * scale)}px ${font}`;
          soloStats.forEach((st, idx) => {
            const ry = tableStartY + idx * rowH + rowH / 2;
            if (idx > 0) {
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.moveTo(blockX + 24 * scale, tableStartY + idx * rowH);
              ctx.lineTo(blockX + blockW - 24 * scale, tableStartY + idx * rowH);
              ctx.stroke();
            }
            ctx.textAlign = 'left';
            ctx.fillStyle = '#8cb594';
            ctx.fillText(st.label, blockX + 24 * scale, ry);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#e6f7e9';
            ctx.fillText(st.value, blockX + blockW - 24 * scale, ry);
          });

          // Card 3: HANDLING block (ARR / DAS / SDF)
          const card3Y = card2Y + card2H + Math.round(18 * scale);
          const card3H = Math.round(145 * scale);
          if (card3Y + card3H < height - 44 * scale) {
            drawScrollerCard(blockX, card3Y, blockW, card3H);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'top';
            ctx.font = `700 ${Math.round(26 * scale)}px ${font}`;
            ctx.fillStyle = '#b4dec0';
            ctx.fillText('HANDLING', blockX + 24 * scale, card3Y + 18 * scale);

            const colW = (blockW - 48 * scale) / 3;
            const handlingCols = [
              ['ARR', `${handlingArr}F`],
              ['DAS', `${handlingDas}F`],
              ['SDF', handlingSdf === '∞' || handlingSdf.toLowerCase() === 'infinity' ? '∞X' : `${handlingSdf}X`],
            ];
            handlingCols.forEach(([lbl, val], idx) => {
              const colX = blockX + 24 * scale + colW * idx;
              if (idx > 0) {
                ctx.strokeStyle = 'rgba(128, 196, 142, 0.16)';
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.moveTo(colX, card3Y + 62 * scale);
                ctx.lineTo(colX, card3Y + card3H - 18 * scale);
                ctx.stroke();
              }
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.font = `700 ${Math.round(13 * scale)}px ${font}`;
              ctx.fillStyle = '#6c9274';
              ctx.fillText(lbl, colX + colW / 2, card3Y + 72 * scale);

              ctx.font = `900 ${Math.round(44 * scale)}px ${font}`;
              ctx.fillStyle = '#d4f5da';
              ctx.fillText(val, colX + colW / 2, card3Y + 106 * scale);
            });
          }

          // Bottom footer bar
          if (replayFooter) {
            ctx.fillStyle = 'rgba(8, 14, 10, 0.85)';
            ctx.fillRect(0, height - 34 * scale, width, 34 * scale);
            ctx.textAlign = 'left';
            ctx.textBaseline = 'middle';
            ctx.font = `600 ${Math.round(14 * scale)}px ${font}`;
            ctx.fillStyle = '#9ec4a6';
            ctx.fillText(replayFooter, 16 * scale, height - 17 * scale);
          }
        }
        if (isZenithTabs && zenithFooterText) {
          ctx.fillStyle = 'rgba(24, 28, 39, 0.92)';
          ctx.fillRect(0, height - fH, width, fH);
          ctx.fillStyle = 'rgba(101, 116, 151, 0.55)';
          ctx.fillRect(0, height - fH, width, Math.max(1, Math.round(1.5 * scale)));
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.font = `600 ${Math.round(17 * scale)}px ${font}`;
          ctx.fillStyle = '#b8c8eb';
          ctx.fillText(zenithFooterText, Math.round(18 * scale), height - fH / 2);
        }
        ctx.restore();

        if (tSec >= resultDurationSec) {
          if (!bgmFadedOut) {
            bgmFadedOut = true;
            try {
              native.audio?.BgmFadeOut?.(fadeOutDur);
            } catch { }
          }
          const fadeOutAlpha = Math.max(0, Math.min(1, (tSec - resultDurationSec) / fadeOutDur));
          ctx.fillStyle = `rgba(0, 0, 0, ${fadeOutAlpha.toFixed(3)})`;
          ctx.fillRect(0, 0, width, height);
        }

        await emitFrame({ forceKeyFrame: rf === 0 || rf === Math.round(fps * 0.45) });

        if (rf % Math.max(10, Math.round(fps / 4)) === 0) {
          previewCtx.drawImage(canvas, 0, 0, 320, 180);
          bridge.sendProgress({
            stage: `Rendering Result Screen (${((rf + 1) / fps).toFixed(1)}s)`,
            progress: 0.91,
            renderedSeconds: encodedCount / fps,
            frame: encodedCount,
            round: roundNum,
            totalRounds: roundCount,
            previewDataUrl: previewCanvas.toDataURL('image/jpeg', 0.65),
          });
          await window.__timeline.yield();
        }
      }
      roundRanges[roundRanges.length - 1].endFrame = encodedCount;
      roundRanges[roundRanges.length - 1].audioEndSec = window.__timeline.seconds;
    }
  }

  // Flush any remaining video frames/chunks before audio mixing
  if (pendingRawFrames.length > 0) {
    await Promise.all(pendingRawFrames);
    pendingRawFrames.length = 0;
  }
  if (videoEncoder) {
    await videoEncoder.flush();
    videoEncoder.close();
    videoEncoder = null;
    await pendingChunkSend;
    if (webCodecsError) throw webCodecsError;
  }

  // 5. Render offline audio (BGM + SFX) aligned per round
  if (window.__zenithPres) {
    try {
      window.__zenithPres.Stop();
    } catch { }
    window.__zenithPres = null;
  }
  if (window.__offlineBgmJobs?.size) {
    await Promise.allSettled([...window.__offlineBgmJobs]);
  }
  bridge.sendProgress({ stage: 'Mixing BGM & SFX audio...', progress: 0.9 });
  const totalTimelineSec = Math.max(0.1, window.__timeline.seconds + 0.1);
  const audioCtx = window.__offlinePrimaryAudioCtx || native.audio?._context;
  let sampleRate = 48000;

  if (audioCtx && typeof audioCtx.__renderOfflineMix === 'function') {
    const mix = await audioCtx.__renderOfflineMix(totalTimelineSec, { bgmVolume, sfxVolume });
    sampleRate = mix.sampleRate;

    const chunkSize = 16384;
    for (const rr of roundRanges) {
      const startSample = Math.max(0, Math.round(rr.audioStartSec * sampleRate));
      const endSample = Math.min(mix.totalSamples, Math.round(rr.audioEndSec * sampleRate));
      for (let offset = startSample; offset < endSample; offset += chunkSize) {
        const len = Math.min(chunkSize, endSample - offset);
        const interleaved = new Float32Array(len * 2);
        for (let k = 0; k < len; k++) {
          interleaved[k * 2] = mix.left[offset + k];
          interleaved[k * 2 + 1] = mix.right[offset + k];
        }
        await bridge.sendAudioChunk(interleaved);
      }
    }
  }

  return {
    encodedFrames: encodedCount,
    totalSimulatedFrames: totalSimFrames,
    fps,
    sampleRate,
    finished: finishedAll,
    roundRanges,
    sfxCount: window.__offlineSfx?.length || 0,
    bgmOpsCount: window.__offlineBgmOps?.length || 0,
  };
};
true;
