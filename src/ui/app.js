const clientBadge = document.getElementById('clientBadge');
const setupBtn = document.getElementById('setupBtn');
const dropZone = document.getElementById('dropZone');
const pickReplayBtn = document.getElementById('pickReplayBtn');
const replayMeta = document.getElementById('replayMeta');
const metaFile = document.getElementById('metaFile');
const metaPlayers = document.getElementById('metaPlayers');
const metaMode = document.getElementById('metaMode');
const metaDuration = document.getElementById('metaDuration');
const outputInput = document.getElementById('outputInput');
const pickOutputBtn = document.getElementById('pickOutputBtn');
const resSelect = document.getElementById('resSelect');
const fpsSelect = document.getElementById('fpsSelect');
const graphicsSelect = document.getElementById('graphicsSelect');
const roundsSelect = document.getElementById('roundsSelect');
const bgOpacityRange = document.getElementById('bgOpacityRange');
const bgOpacityVal = document.getElementById('bgOpacityVal');
const boardOpacityRange = document.getElementById('boardOpacityRange');
const boardOpacityVal = document.getElementById('boardOpacityVal');
const appearanceInput = document.getElementById('appearanceInput');
const pickAppearanceBtn = document.getElementById('pickAppearanceBtn');
const countdownCheck = document.getElementById('countdownCheck');
const headerCheck = document.getElementById('headerCheck');
const splitRoundsCheck = document.getElementById('splitRoundsCheck');
const statusText = document.getElementById('statusText');
const speedText = document.getElementById('speedText');
const progressBar = document.getElementById('progressBar');
const renderBtn = document.getElementById('renderBtn');
const stopBtn = document.getElementById('stopBtn');
const openFolderBtn = document.getElementById('openFolderBtn');

const previewCard = document.getElementById('previewCard');
const previewCanvas = document.getElementById('previewCanvas');
const previewRoundSelect = document.getElementById('previewRoundSelect');
const previewUseRoundBtn = document.getElementById('previewUseRoundBtn');
const previewSpeedSelect = document.getElementById('previewSpeedSelect');
const previewPlayBtn = document.getElementById('previewPlayBtn');
const previewSeek = document.getElementById('previewSeek');
const previewTime = document.getElementById('previewTime');

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const previewPlayer = new window.ReplayPreviewPlayer(previewCanvas, (frame, maxFrame) => {
  previewSeek.max = String(maxFrame);
  previewSeek.value = String(frame);
  previewTime.textContent = `${formatTime(frame / 60)} / ${formatTime(maxFrame / 60)}`;
  previewPlayBtn.textContent = previewPlayer.playing ? 'Pause' : 'Play';
});

previewPlayBtn.addEventListener('click', () => {
  if (previewPlayer.playing) previewPlayer.pause();
  else previewPlayer.play();
  previewPlayBtn.textContent = previewPlayer.playing ? 'Pause' : 'Play';
});

previewRoundSelect.addEventListener('change', async () => {
  await loadPreviewRound(Number(previewRoundSelect.value));
});

previewSpeedSelect.addEventListener('change', () => {
  previewPlayer.speed = Number(previewSpeedSelect.value) || 1;
});

previewSeek.addEventListener('input', () => {
  previewPlayer.pause();
  previewPlayer.seek(Number(previewSeek.value));
  previewPlayBtn.textContent = 'Play';
});

previewUseRoundBtn.addEventListener('click', () => {
  roundsSelect.value = String(Number(previewRoundSelect.value) + 1);
});

let selectedReplayPath = null;
let lastOutputPath = null;
let busy = false;

function updateButtons() {
  renderBtn.disabled = busy || !selectedReplayPath || !outputInput.value.trim();
  setupBtn.disabled = busy;
  stopBtn.classList.toggle('hidden', !busy);
  stopBtn.disabled = !busy;
}

bgOpacityRange.addEventListener('input', () => {
  bgOpacityVal.textContent = `${bgOpacityRange.value}%`;
});
boardOpacityRange.addEventListener('input', () => {
  boardOpacityVal.textContent = `${boardOpacityRange.value}%`;
});

async function refreshClientStatus() {
  const status = await window.api.getClientStatus();
  if (status.ready) {
    clientBadge.textContent = 'TETR.IO Engine Cached';
    clientBadge.className = 'badge badge-ok';
  } else {
    clientBadge.textContent = 'Engine Not Cached (Setup Needed)';
    clientBadge.className = 'badge badge-warn';
  }
}

async function loadPreviewRound(roundIndex) {
  if (!selectedReplayPath) return;
  previewPlayer.pause();
  previewPlayBtn.textContent = 'Play';
  previewTime.textContent = 'Loading...';
  try {
    const data = await window.api.previewRound(selectedReplayPath, roundIndex);
    previewPlayer.loadRoundData(data);
  } catch (err) {
    previewTime.textContent = `Preview error: ${err.message}`;
  }
}

async function loadReplayFile(filePath) {
  try {
    const info = await window.api.inspectReplay(filePath);
    selectedReplayPath = info.path;
    metaFile.textContent = info.filename;
    metaPlayers.textContent = info.players.join(' vs ') || 'Unknown';
    metaMode.textContent = `${info.mode} · ${info.roundCount} round${info.roundCount > 1 ? 's' : ''}`;
    metaDuration.textContent = `~${info.estimatedSeconds}s`;
    replayMeta.classList.remove('hidden');

    if (!outputInput.value.trim()) {
      outputInput.value = info.path.replace(/\.(ttrm?|json)$/i, '') + '.mp4';
    }

    // Populate Rounds dropdown from replay
    roundsSelect.innerHTML = '';
    const allOpt = document.createElement('option');
    allOpt.value = '';
    allOpt.textContent = info.roundCount > 1 ? `All Rounds (${info.roundCount})` : 'All Rounds (1)';
    roundsSelect.appendChild(allOpt);
    for (let i = 1; i <= info.roundCount; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `Round ${i}`;
      roundsSelect.appendChild(opt);
    }

    // Populate lightweight 2D replay preview
    previewRoundSelect.innerHTML = '';
    for (let i = 0; i < info.roundCount; i++) {
      const opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = `Round ${i + 1}`;
      previewRoundSelect.appendChild(opt);
    }
    // Preview temporarily disabled for troubleshooting
    previewCard.classList.add('hidden');
    previewPlayer.pause();

    statusText.textContent = 'Replay loaded and ready to render.';
    updateButtons();
  } catch (err) {
    statusText.textContent = `Error loading replay: ${err.message}`;
  }
}

window.api.onProgress((data) => {
  if (data.stage) statusText.textContent = data.stage;
  if (typeof data.progress === 'number') {
    progressBar.style.width = `${Math.round(Math.max(0, Math.min(1, data.progress)) * 100)}%`;
  }
  speedText.textContent = data.speed ? `${data.speed.toFixed(2)}x` : '';
});

setupBtn.addEventListener('click', async () => {
  busy = true;
  updateButtons();
  openFolderBtn.classList.add('hidden');
  try {
    await window.api.setupClient(selectedReplayPath);
    await refreshClientStatus();
    statusText.textContent = 'TETR.IO engine cached successfully.';
  } catch (err) {
    statusText.textContent = `Setup failed: ${err.message}`;
  } finally {
    busy = false;
    updateButtons();
  }
});

pickReplayBtn.addEventListener('click', async () => {
  const filePath = await window.api.pickReplay();
  if (filePath) await loadReplayFile(filePath);
});

dropZone.addEventListener('dragover', (e) => {
  e.preventDefault();
  dropZone.classList.add('dragover');
});
dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
dropZone.addEventListener('drop', async (e) => {
  e.preventDefault();
  dropZone.classList.remove('dragover');
  const file = e.dataTransfer?.files?.[0];
  if (file?.path) await loadReplayFile(file.path);
});

pickOutputBtn.addEventListener('click', async () => {
  const out = await window.api.pickOutput(outputInput.value || 'replay.mp4');
  if (out) {
    outputInput.value = out;
    updateButtons();
  }
});

pickAppearanceBtn.addEventListener('click', async () => {
  const file = await window.api.pickAppearance();
  if (file) appearanceInput.value = file;
});

outputInput.addEventListener('input', updateButtons);

renderBtn.addEventListener('click', async () => {
  if (!selectedReplayPath || !outputInput.value.trim()) return;
  busy = true;
  updateButtons();
  openFolderBtn.classList.add('hidden');
  progressBar.style.width = '0%';
  speedText.textContent = '';

  const [width, height] = resSelect.value.split('x').map(Number);

  try {
    const res = await window.api.startRender({
      replayPath: selectedReplayPath,
      outputPath: outputInput.value.trim(),
      width,
      height,
      fps: Number(fpsSelect.value),
      roundsSpec: roundsSelect.value,
      appearancePath: appearanceInput.value.trim(),
      graphicsPreset: graphicsSelect.value,
      bgOpacity: Number(bgOpacityRange.value),
      boardOpacity: Number(boardOpacityRange.value),
      countdown: countdownCheck.checked,
      showHeader: headerCheck.checked,
      splitRounds: splitRoundsCheck.checked,
    });
    lastOutputPath = res.outputPath;
    await refreshClientStatus();
    statusText.textContent = `Done! Saved ${res.frames} frames (${res.durationSec.toFixed(1)}s) via ${res.encoderMode}.`;
    openFolderBtn.classList.remove('hidden');
  } catch (err) {
    statusText.textContent = err.message?.includes('stopped') ? 'Render stopped.' : `Render failed: ${err.message}`;
  } finally {
    busy = false;
    updateButtons();
  }
});

stopBtn.addEventListener('click', async () => {
  stopBtn.disabled = true;
  statusText.textContent = 'Stopping render...';
  await window.api.stopRender();
});

openFolderBtn.addEventListener('click', () => {
  if (lastOutputPath) window.api.openFolder(lastOutputPath);
});

refreshClientStatus();
updateButtons();

