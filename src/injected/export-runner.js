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
  showScoreboard = true,
  scoreboard = null,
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
  if (!startEl) throw new Error('TETR.IO did not open replay import dialog.');

  // Ensure TETR.IO's stage layout is centered for the window size before freezing
  window.dispatchEvent(new Event('resize'));
  await new Promise((r) => setTimeout(r, 150));

  // 3. Freeze virtual clock right before starting replay playback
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

  // Lightweight 320x180 preview canvas for real-time Media Encoder-style monitor
  const previewCanvas = document.createElement('canvas');
  previewCanvas.width = 320;
  previewCanvas.height = 180;
  const previewCtx = previewCanvas.getContext('2d', { alpha: false });

  const dataReplayEl = document.getElementById('data_replay');
  const font = dataReplayEl ? getComputedStyle(dataReplayEl).fontFamily : 'sans-serif';

  // Stream raw RGBA frames directly to FFmpeg stdin (zero temp video file, exact 60fps & duration)
  bridge.notifyEncoderMode('ffmpeg-pipe');

  // 4. Simulation & Frame Capture Loop across all selected rounds
  const soloGames = singleplayer ? [native.soloReplay] : null;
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

      const games = soloGames || native.games;
      const rt = document.getElementById('replaytools');
      if (
        (games && games.length > 0) ||
        (rt && !rt.classList.contains('disabled') && !rt.classList.contains('hidden'))
      ) {
        started = true;
      }

      if (started && rt && rt.classList.contains('hidden')) {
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

      // Let microtasks settle deterministically
      for (let s = 0; s < 8; s++) await Promise.resolve();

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

      if (showScoreboard && scoreboard && !singleplayer) {
        const scores = scoreboard.perRound?.[roundNum - 1] || { s1: 0, s2: 0 };
        const cx = width / 2;
        const scale = height / 1080;
        const titleY = Math.round(24 * scale);
        const boxW = Math.round(44 * scale);
        const boxH = Math.round(46 * scale);
        const boxY = Math.round(32 * scale);
        const gapHalf = Math.round(14 * scale);
        const barW = Math.round(210 * scale);

        ctx.save();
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
        leftGrad.addColorStop(0, 'rgba(6, 14, 34, 0)');
        leftGrad.addColorStop(1, 'rgba(10, 25, 62, 0.85)');
        ctx.fillStyle = leftGrad;
        ctx.fillRect(cx - gapHalf - boxW - barW, boxY + 4 * scale, barW, boxH - 8 * scale);

        // Right gradient bar (red)
        const rightGrad = ctx.createLinearGradient(cx + gapHalf + boxW, 0, cx + gapHalf + boxW + barW, 0);
        rightGrad.addColorStop(0, 'rgba(62, 12, 12, 0.85)');
        rightGrad.addColorStop(1, 'rgba(34, 6, 6, 0)');
        ctx.fillStyle = rightGrad;
        ctx.fillRect(cx + gapHalf + boxW, boxY + 4 * scale, barW, boxH - 8 * scale);

        // Player 1 name (blue)
        ctx.textAlign = 'right';
        ctx.font = `bold ${Math.round(18 * scale)}px ${font}`;
        ctx.fillStyle = '#3b82f6';
        ctx.fillText(scoreboard.p1Name, cx - gapHalf - boxW - 12 * scale, boxY + boxH / 2);

        // Player 2 name (red)
        ctx.textAlign = 'left';
        ctx.fillStyle = '#ef4444';
        ctx.fillText(scoreboard.p2Name, cx + gapHalf + boxW + 12 * scale, boxY + boxH / 2);

        // Score boxes
        const radius = Math.round(5 * scale);
        ctx.fillStyle = '#15429e';
        ctx.beginPath();
        ctx.roundRect(cx - gapHalf - boxW, boxY, boxW, boxH, radius);
        ctx.fill();

        ctx.fillStyle = '#991b1b';
        ctx.beginPath();
        ctx.roundRect(cx + gapHalf, boxY, boxW, boxH, radius);
        ctx.fill();

        // Score numbers & dash
        ctx.textAlign = 'center';
        ctx.fillStyle = '#ffffff';
        ctx.font = `bold ${Math.round(30 * scale)}px ${font}`;
        ctx.fillText(String(scores.s1), cx - gapHalf - boxW / 2, boxY + boxH / 2 + 1 * scale);
        ctx.fillText(String(scores.s2), cx + gapHalf + boxW / 2, boxY + boxH / 2 + 1 * scale);

        ctx.fillStyle = '#9ca3af';
        ctx.font = `bold ${Math.round(22 * scale)}px ${font}`;
        ctx.fillText('-', cx, boxY + boxH / 2);
        ctx.restore();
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

      const imgData = ctx.getImageData(0, 0, width, height);
      await bridge.sendRawFrame(new Uint8Array(imgData.data.buffer));
      encodedCount++;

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

    // Play TETR.IO's built-in victory SFX + render Winner & Match Result Screen at the end of the match
    const isFinalRound = rIdx === targetRounds.length - 1 && (singleplayer || roundNum === roundCount);
    if (isFinalRound && !singleplayer && scoreboard?.final) {
      try {
        native.audio?.SePlay?.('victory');
      } catch {}

      const resultFrames = Math.round(fps * 3.8);
      const scale = height / 1080;
      const cx = width / 2;
      const finalInfo = scoreboard.final;
      let resultSimSteps = 0;

      for (let rf = 0; rf < resultFrames; rf++) {
        const targetStep = Math.round(((rf + 1) * 60) / fps);
        while (resultSimSteps < targetStep) {
          window.__timeline.step(1000 / 60);
          resultSimSteps++;
        }
        for (let s = 0; s < 4; s++) await Promise.resolve();

        // Keep TETR.IO's Pixi stage & background animating smoothly underneath
        if (bgOpacity < 100 && native.app.stage?.children?.length > 0) {
          native.app.stage.children[0].alpha = Math.max(0, Math.min(1, bgOpacity / 100));
        }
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

        const alpha = Math.min(1, rf / Math.max(1, Math.round(fps * 0.35)));
        ctx.save();
        ctx.fillStyle = `rgba(8, 10, 16, ${0.8 * alpha})`;
        ctx.fillRect(0, 0, width, height);

        ctx.globalAlpha = alpha;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';

        // TETR.IO #victory style header
        ctx.font = `bold ${Math.round(20 * scale)}px ${font}`;
        ctx.fillStyle = '#fbbf24';
        ctx.fillText('WINNER!', cx, Math.round(145 * scale));

        ctx.font = `900 ${Math.round(64 * scale)}px ${font}`;
        ctx.fillStyle = finalInfo.winnerSide === 1 ? '#60a5fa' : '#f87171';
        ctx.fillText(finalInfo.winner, cx, Math.round(215 * scale));

        ctx.font = `bold ${Math.round(22 * scale)}px ${font}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(`${scoreboard.title}  ·  ${finalInfo.s1} - ${finalInfo.s2}`, cx, Math.round(278 * scale));

        // Player Result Cards
        const cardW = Math.round(370 * scale);
        const cardH = Math.round(330 * scale);
        const cardY = Math.round(345 * scale);
        const gap = Math.round(60 * scale);

        const drawResultCard = (x, name, score, stats, isWinner, accentHex) => {
          ctx.fillStyle = isWinner ? 'rgba(30, 41, 59, 0.95)' : 'rgba(17, 24, 39, 0.9)';
          ctx.strokeStyle = isWinner ? '#fbbf24' : 'rgba(255,255,255,0.14)';
          ctx.lineWidth = isWinner ? 3 * scale : 1.5 * scale;
          ctx.beginPath();
          ctx.roundRect(x, cardY, cardW, cardH, 14 * scale);
          ctx.fill();
          ctx.stroke();

          if (isWinner) {
            ctx.fillStyle = '#fbbf24';
            ctx.font = `bold ${Math.round(15 * scale)}px ${font}`;
            ctx.fillText('★ WINNER', x + cardW / 2, cardY + 28 * scale);
          }

          ctx.fillStyle = accentHex;
          ctx.font = `bold ${Math.round(28 * scale)}px ${font}`;
          ctx.fillText(name, x + cardW / 2, cardY + 74 * scale);

          ctx.fillStyle = '#ffffff';
          ctx.font = `900 ${Math.round(56 * scale)}px ${font}`;
          ctx.fillText(String(score), x + cardW / 2, cardY + 140 * scale);

          ctx.fillStyle = '#cbd5e1';
          ctx.font = `${Math.round(18 * scale)}px ${font}`;
          const lines = [];
          if (typeof stats?.apm === 'number') lines.push(`APM: ${stats.apm.toFixed(1)}`);
          if (typeof stats?.pps === 'number') lines.push(`PPS: ${stats.pps.toFixed(2)}`);
          if (typeof stats?.vs === 'number') lines.push(`VS: ${stats.vs.toFixed(1)}`);
          if (lines.length === 0) lines.push(`ROUNDS WON: ${score}`);
          lines.forEach((line, idx) => {
            ctx.fillText(line, x + cardW / 2, cardY + (212 + idx * 34) * scale);
          });
        };

        drawResultCard(
          cx - gap / 2 - cardW,
          scoreboard.p1Name,
          finalInfo.s1,
          finalInfo.p1Stats,
          finalInfo.winnerSide === 1,
          '#60a5fa'
        );
        drawResultCard(
          cx + gap / 2,
          scoreboard.p2Name,
          finalInfo.s2,
          finalInfo.p2Stats,
          finalInfo.winnerSide === 2,
          '#f87171'
        );

        ctx.restore();

        const imgData = ctx.getImageData(0, 0, width, height);
        await bridge.sendRawFrame(new Uint8Array(imgData.data.buffer));
        encodedCount++;

        if (rf % Math.max(10, Math.round(fps / 4)) === 0) {
          previewCtx.drawImage(canvas, 0, 0, 320, 180);
          bridge.sendProgress({
            stage: `Rendering Match Results (${((rf + 1) / fps).toFixed(1)}s)`,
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
    }
  }

  // 5. Render offline audio (BGM + SFX) aligned per round
  bridge.sendProgress({ stage: 'Mixing BGM & SFX audio...', progress: 0.9 });
  const totalTimelineSec = Math.max(0.1, window.__timeline.seconds + 0.1);
  const audioCtx = window.__offlinePrimaryAudioCtx || native.audio?._context;
  let sampleRate = 48000;

  if (audioCtx && typeof audioCtx.__renderOfflineMix === 'function') {
    const mix = await audioCtx.__renderOfflineMix(totalTimelineSec);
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
