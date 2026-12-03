// Runs inside the hidden TETR.IO Electron window to export a replay cleanly
// with TETR.IO's replay tool UI completely removed.
window.__runReplayExport = async function ({
  replayJson,
  singleplayer,
  width,
  height,
  fps,
  maxSeconds,
  selectedRounds,
  showHeader = false,
  roundCount = 1,
  bgOpacity = 100,
  countdown = true,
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
  if (!startEl) throw new Error('TETR.IO did not open replay import dialog.');

  // Ensure TETR.IO's stage layout is centered for the window size before freezing
  window.dispatchEvent(new Event('resize'));
  await new Promise((r) => setTimeout(r, 150));

  // 3. Freeze virtual clock right before starting replay playback
  window.__timeline.freeze();
  window.__timeline.restartOrigin();
  window.__offlineSfx.length = 0;

  startEl.click();

  // Step only until the replay view opens (#replay is visible), BEFORE the 3-2-1-GO countdown plays
  for (let i = 0; i < 120; i++) {
    window.__timeline.step(1000 / 60);
    await Promise.resolve();
    const replayEl = document.getElementById('replay');
    if (replayEl && !replayEl.classList.contains('hidden')) break;
  }

  // Wait for any initial BGM decoding jobs
  if (window.__offlineBgmJobs?.size) {
    await Promise.allSettled([...window.__offlineBgmJobs]);
  }

  // Record exact audio timeline offset right before frame 0 (includes full 3-2-1-GO countdown)
  const audioOriginSec = window.__timeline.seconds;

  // Detach Pixi's automatic render so we render deterministically once per output frame
  native.app.ticker.remove(native.app.render, native.app);
  native.app.renderer.clearBeforeRender = true;
  if (native.foreground?.renderer) {
    native.foreground.renderer.clearBeforeRender = true;
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false, willReadFrequently: false });
  const dataReplayEl = document.getElementById('data_replay');
  const font = dataReplayEl ? getComputedStyle(dataReplayEl).fontFamily : 'sans-serif';

  // Stream raw RGBA frames directly to FFmpeg stdin (zero temp video file, exact 60fps & duration)
  const useWebCodecs = false;
  bridge.notifyEncoderMode('ffmpeg-pipe');

  // 4. Simulation & Frame Capture Loop
  const soloGames = singleplayer ? [native.soloReplay] : null;
  const selection = Array.isArray(selectedRounds) && selectedRounds.length > 0 ? new Set(selectedRounds) : null;
  const lastSelected = selection ? Math.max(...selection) : null;
  const maxFrames = Math.ceil(maxSeconds * fps);

  let count = 0;
  let encodedCount = 0;
  let simulationSteps = 0;
  let started = false;
  let finished = false;
  let activeRound = null;
  let roundStartFrame = 0;
  let timelineRound = null;
  const roundRanges = [];

  let simRoundStartFrame = 0;

  const wallStart = window.__timeline.wallNow();

  for (let i = 0; i < maxFrames; i++) {
    // Simulate game at fixed 60 Hz
    const targetStep = Math.round(((i + 1) * 60) / fps);
    while (simulationSteps < targetStep) {
      window.__timeline.step(1000 / 60);
      simulationSteps++;
    }

    const games = soloGames || native.games;
    const rt = document.getElementById('replaytools');
    if (
      (games && games.length > 0) ||
      (rt && !rt.classList.contains('disabled') && !rt.classList.contains('hidden'))
    ) {
      started = true;
    }

    if (started && rt && rt.classList.contains('hidden')) {
      finished = true;
      break;
    }

    // Let microtasks settle deterministically
    for (let s = 0; s < 8; s++) await Promise.resolve();

    const spans = dataReplayEl
      ? [...dataReplayEl.querySelectorAll(':scope > span')].map((el) => el.textContent)
      : [];
    const roundFromText = dataReplayEl?.textContent?.match(/round\s+(\d+)/i)?.[1];
    const currentRound = Number(spans[2] || roundFromText || 1);
    const shouldRender = !selection || selection.has(currentRound);

    if (lastSelected !== null && currentRound > lastSelected) {
      finished = true;
      break;
    }

    if (currentRound !== timelineRound) {
      if (timelineRound !== null && activeRound !== null) {
        roundRanges.push({
          round: activeRound,
          startFrame: roundStartFrame,
          endFrame: encodedCount,
          simStartFrame: simRoundStartFrame,
          simEndFrame: count,
        });
      }
      timelineRound = currentRound;
      if (shouldRender) {
        activeRound = currentRound;
        roundStartFrame = encodedCount;
        simRoundStartFrame = count;
      } else {
        activeRound = null;
      }
    }

    if (shouldRender) {
      // Apply background opacity to the bottom-most Pixi background container if present
      if (bgOpacity < 100 && native.app.stage?.children?.length > 0) {
        native.app.stage.children[0].alpha = Math.max(0, Math.min(1, bgOpacity / 100));
      }

      // Render Pixi stage to WebGL canvas synchronously (with clearBeforeRender = true)
      native.app.renderer.clear();
      native.app.renderer.render(native.app.stage);

      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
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

      if (showHeader) {
        const label = singleplayer
          ? spans.filter(Boolean).join(' · ')
          : `${spans[0] || ''} VS ${spans[1] || ''}${currentRound ? ` · ROUND ${currentRound} / ${roundCount}` : ''}`;
        ctx.fillStyle = '#080808dd';
        ctx.fillRect(0, 0, width, height * 0.055);
        ctx.fillStyle = '#ff8a00';
        ctx.font = `bold ${Math.round(height * 0.028)}px ${font}`;
        ctx.fillText('TETR.IO', width * 0.02, height * 0.038);
        ctx.fillStyle = '#ffffff';
        ctx.font = `${Math.round(height * 0.024)}px ${font}`;
        ctx.fillText(label, width * 0.13, height * 0.036);
      }

      const imgData = ctx.getImageData(0, 0, width, height);
      await bridge.sendRawFrame(new Uint8Array(imgData.data.buffer));

      encodedCount++;
    }

    count++;

    if (i % Math.max(1, Math.round(fps / 2)) === 0) {
      const elapsedWall = (window.__timeline.wallNow() - wallStart) / 1000;
      const renderedSec = encodedCount / fps;
      bridge.sendProgress({
        stage: `Rendering round ${currentRound}/${roundCount} (${renderedSec.toFixed(1)}s)`,
        progress: Math.min(0.88, 0.08 + 0.8 * (count / Math.max(1, maxFrames))),
        renderedSeconds: renderedSec,
        speed: elapsedWall > 0.1 ? renderedSec / elapsedWall : 0,
        round: currentRound,
      });
      await window.__timeline.yield();
    }
  }

  if (activeRound !== null) {
    roundRanges.push({
      round: activeRound,
      startFrame: roundStartFrame,
      endFrame: encodedCount,
      simStartFrame: simRoundStartFrame,
      simEndFrame: count,
    });
  }

  // 5. Render offline audio (BGM + SFX)
  bridge.sendProgress({ stage: 'Mixing BGM & SFX audio...', progress: 0.9 });
  const totalDurationSec = Math.max(0.1, audioOriginSec + count / fps);
  const audioCtx = window.__offlinePrimaryAudioCtx || native.audio?._context;
  let sampleRate = 48000;

  if (audioCtx && typeof audioCtx.__renderOfflineMix === 'function') {
    const mix = await audioCtx.__renderOfflineMix(totalDurationSec);
    sampleRate = mix.sampleRate;

    const rangesToWrite =
      roundRanges.length > 0
        ? roundRanges
        : [{ simStartFrame: 0, simEndFrame: encodedCount }];

    const chunkSize = 16384;
    for (const rr of rangesToWrite) {
      const startSample = Math.max(0, Math.round((audioOriginSec + rr.simStartFrame / fps) * sampleRate));
      const endSample = Math.min(mix.totalSamples, Math.round((audioOriginSec + rr.simEndFrame / fps) * sampleRate));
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
    totalSimulatedFrames: count,
    fps,
    sampleRate,
    finished,
    roundRanges,
    sfxCount: window.__offlineSfx?.length || 0,
    bgmOpsCount: window.__offlineBgmOps?.length || 0,
  };
};
true;

