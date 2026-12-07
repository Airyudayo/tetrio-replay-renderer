// Tabs, Sliding Indicator, Theme & Settings Modal
const tabBtns = document.querySelectorAll('.tab-btn');
const tabPanels = document.querySelectorAll('.tab-panel');
const tabIndicator = document.getElementById('tabIndicator');
const settingsBtn = document.getElementById('settingsBtn');
const settingsModal = document.getElementById('settingsModal');
const closeSettingsBtn = document.getElementById('closeSettingsBtn');
const doneSettingsBtn = document.getElementById('doneSettingsBtn');
const themeSelect = document.getElementById('themeSelect');

function moveTabIndicator(btn) {
  if (!btn || !tabIndicator) return;
  tabIndicator.style.width = `${btn.offsetWidth}px`;
  tabIndicator.style.transform = `translateX(${btn.offsetLeft - 4}px)`;
}

function applyTheme(theme) {
  const mode = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', mode);
  themeSelect.value = mode;
  localStorage.setItem('appTheme', mode);
}

applyTheme(localStorage.getItem('appTheme') || 'dark');
themeSelect.addEventListener('change', () => applyTheme(themeSelect.value));

for (const btn of tabBtns) {
  btn.addEventListener('click', () => {
    const target = btn.dataset.tab;
    tabBtns.forEach((b) => b.classList.toggle('active', b === btn));
    tabPanels.forEach((p) => p.classList.toggle('active', p.id === `tab-${target}`));
    moveTabIndicator(btn);
  });
}

window.addEventListener('resize', () => {
  moveTabIndicator(document.querySelector('.tab-btn.active'));
});
requestAnimationFrame(() => moveTabIndicator(document.querySelector('.tab-btn.active')));

function toggleSettings(open) {
  settingsModal.classList.toggle('open', open);
  settingsModal.setAttribute('aria-hidden', open ? 'false' : 'true');
}
settingsBtn.addEventListener('click', () => toggleSettings(true));
closeSettingsBtn.addEventListener('click', () => toggleSettings(false));
doneSettingsBtn.addEventListener('click', () => toggleSettings(false));
settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) toggleSettings(false);
});

// Client & Appearance Settings
const clientBadge = document.getElementById('clientBadge');
const cachePathInput = document.getElementById('cachePathInput');
const setupBtn = document.getElementById('setupBtn');
const appearanceInput = document.getElementById('appearanceInput');
const pickAppearanceBtn = document.getElementById('pickAppearanceBtn');
const clearAppearanceBtn = document.getElementById('clearAppearanceBtn');

// Render Tab Elements
const dropZone = document.getElementById('dropZone');
const pickReplayBtn = document.getElementById('pickReplayBtn');
const replayIdInput = document.getElementById('replayIdInput');
const fetchReplayBtn = document.getElementById('fetchReplayBtn');
const replayMeta = document.getElementById('replayMeta');
const metaFile = document.getElementById('metaFile');
const metaPlayers = document.getElementById('metaPlayers');
const metaMode = document.getElementById('metaMode');
const metaDuration = document.getElementById('metaDuration');
const outputInput = document.getElementById('outputInput');
const pickOutputBtn = document.getElementById('pickOutputBtn');
const resSelect = document.getElementById('resSelect');
const fpsSelect = document.getElementById('fpsSelect');
const roundsDropdown = document.getElementById('roundsDropdown');
const roundsDropdownBtn = document.getElementById('roundsDropdownBtn');
const roundsSummary = document.getElementById('roundsSummary');
const roundsDropdownMenu = document.getElementById('roundsDropdownMenu');
const roundsAllBtn = document.getElementById('roundsAllBtn');
const roundsNoneBtn = document.getElementById('roundsNoneBtn');
const roundsChecklist = document.getElementById('roundsChecklist');
const countdownCheck = document.getElementById('countdownCheck');
const countdownLabel = document.getElementById('countdownLabel');
const profileCheck = document.getElementById('profileCheck');
const scoreboardCheck = document.getElementById('scoreboardCheck');
const scoreboardLabel = document.getElementById('scoreboardLabel');
const headerCheck = document.getElementById('headerCheck');
const splitRoundsCheck = document.getElementById('splitRoundsCheck');

// Live Render Monitor Elements
const encoderBadge = document.getElementById('encoderBadge');
const livePreviewImg = document.getElementById('livePreviewImg');
const livePreviewPlaceholder = document.getElementById('livePreviewPlaceholder');
const teleFrame = document.getElementById('teleFrame');
const teleTime = document.getElementById('teleTime');
const teleRound = document.getElementById('teleRound');
const teleSpeed = document.getElementById('teleSpeed');
const statusText = document.getElementById('statusText');
const pctText = document.getElementById('pctText');
const progressBar = document.getElementById('progressBar');
const renderBtn = document.getElementById('renderBtn');
const stopBtn = document.getElementById('stopBtn');
const openFolderBtn = document.getElementById('openFolderBtn');

// Engine Tab Elements (Graphics + Gameplay)
const graphicsSelect = document.getElementById('graphicsSelect');
const encoderSelect = document.getElementById('encoderSelect');
const bgOpacityRange = document.getElementById('bgOpacityRange');
const bgOpacityVal = document.getElementById('bgOpacityVal');
const boardOpacityRange = document.getElementById('boardOpacityRange');
const boardOpacityVal = document.getElementById('boardOpacityVal');
const gridOpacityRange = document.getElementById('gridOpacityRange');
const gridOpacityVal = document.getElementById('gridOpacityVal');
const shadowOpacityRange = document.getElementById('shadowOpacityRange');
const shadowOpacityVal = document.getElementById('shadowOpacityVal');
const particlesRange = document.getElementById('particlesRange');
const particlesVal = document.getElementById('particlesVal');
const bloomRange = document.getElementById('bloomRange');
const bloomVal = document.getElementById('bloomVal');
const chromaRange = document.getElementById('chromaRange');
const chromaVal = document.getElementById('chromaVal');
const flashwaveRange = document.getElementById('flashwaveRange');
const flashwaveVal = document.getElementById('flashwaveVal');
const bouncinessRange = document.getElementById('bouncinessRange');
const bouncinessVal = document.getElementById('bouncinessVal');
const shakinessRange = document.getElementById('shakinessRange');
const shakinessVal = document.getElementById('shakinessVal');
const bgmVolumeRange = document.getElementById('bgmVolumeRange');
const bgmVolumeVal = document.getElementById('bgmVolumeVal');
const sfxVolumeRange = document.getElementById('sfxVolumeRange');
const sfxVolumeVal = document.getElementById('sfxVolumeVal');
const actionTextSelect = document.getElementById('actionTextSelect');
const colorShadowCheck = document.getElementById('colorShadowCheck');
const kosCheck = document.getElementById('kosCheck');
const fireCheck = document.getElementById('fireCheck');
const spinCheck = document.getElementById('spinCheck');
const invertCheck = document.getElementById('invertCheck');
const resetEngineBtn = document.getElementById('resetEngineBtn');

const rangeBindings = [
  [bgOpacityRange, bgOpacityVal],
  [boardOpacityRange, boardOpacityVal],
  [gridOpacityRange, gridOpacityVal],
  [shadowOpacityRange, shadowOpacityVal],
  [particlesRange, particlesVal],
  [bloomRange, bloomVal],
  [chromaRange, chromaVal],
  [flashwaveRange, flashwaveVal],
  [bouncinessRange, bouncinessVal],
  [shakinessRange, shakinessVal],
  [bgmVolumeRange, bgmVolumeVal],
  [sfxVolumeRange, sfxVolumeVal],
];

const ENGINE_STORAGE_KEY = 'engineConfig';
const engineValueControls = [
  ['graphics', graphicsSelect],
  ['bgOpacity', bgOpacityRange],
  ['boardOpacity', boardOpacityRange],
  ['gridOpacity', gridOpacityRange],
  ['shadowOpacity', shadowOpacityRange],
  ['particles', particlesRange],
  ['bloom', bloomRange],
  ['chroma', chromaRange],
  ['flashwave', flashwaveRange],
  ['bounciness', bouncinessRange],
  ['shakiness', shakinessRange],
  ['bgmVolume', bgmVolumeRange],
  ['sfxVolume', sfxVolumeRange],
  ['actionText', actionTextSelect],
];
const engineCheckControls = [
  ['colorShadow', colorShadowCheck],
  ['kos', kosCheck],
  ['fire', fireCheck],
  ['spin', spinCheck],
  ['invert', invertCheck],
];

function saveEngineConfig() {
  try {
    const data = {};
    for (const [key, el] of engineValueControls) data[key] = el.value;
    for (const [key, el] of engineCheckControls) data[key] = el.checked;
    localStorage.setItem(ENGINE_STORAGE_KEY, JSON.stringify(data));
  } catch { }
}

function loadEngineConfig() {
  try {
    const raw = localStorage.getItem(ENGINE_STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return;
    for (const [key, el] of engineValueControls) {
      if (data[key] !== undefined) el.value = String(data[key]);
    }
    for (const [key, el] of engineCheckControls) {
      if (typeof data[key] === 'boolean') el.checked = data[key];
    }
    for (const [input, label] of rangeBindings) {
      label.textContent = `${input.value}%`;
    }
  } catch { }
}

for (const [input, label] of rangeBindings) {
  input.addEventListener('input', () => {
    label.textContent = `${input.value}%`;
    saveEngineConfig();
  });
}

for (const [, el] of [
  ['graphics', graphicsSelect],
  ['actionText', actionTextSelect],
  ...engineCheckControls,
]) {
  el.addEventListener('change', saveEngineConfig);
}

loadEngineConfig();

resetEngineBtn.addEventListener('click', () => {
  graphicsSelect.value = 'high';
  bgOpacityRange.value = '100';
  boardOpacityRange.value = '85';
  gridOpacityRange.value = '10';
  shadowOpacityRange.value = '15';
  particlesRange.value = '60';
  bloomRange.value = '100';
  chromaRange.value = '50';
  flashwaveRange.value = '100';
  bouncinessRange.value = '100';
  shakinessRange.value = '100';
  bgmVolumeRange.value = '100';
  sfxVolumeRange.value = '100';
  actionTextSelect.value = 'all';
  colorShadowCheck.checked = false;
  kosCheck.checked = true;
  fireCheck.checked = true;
  spinCheck.checked = true;
  invertCheck.checked = false;
  for (const [input, label] of rangeBindings) {
    label.textContent = `${input.value}%`;
  }
  saveEngineConfig();
});

let selectedReplayPath = null;
let lastOutputPath = null;
let busy = false;
let totalReplayRounds = 0;
let isSingleplayerReplay = false;

function getSelectedRoundsSpec() {
  const boxes = [...roundsChecklist.querySelectorAll('input[type="checkbox"]')];
  if (boxes.length === 0) return '';
  const checked = boxes.filter((b) => b.checked).map((b) => b.value);
  if (checked.length === 0 || checked.length === boxes.length) return '';
  return checked.join(',');
}

function updateRoundsSummary() {
  const boxes = [...roundsChecklist.querySelectorAll('input[type="checkbox"]')];
  if (boxes.length === 0) {
    roundsSummary.textContent = 'All Rounds';
    return;
  }
  const checked = boxes.filter((b) => b.checked).map((b) => b.value);
  if (checked.length === boxes.length) {
    roundsSummary.textContent = `All (${boxes.length})`;
  } else if (checked.length === 0) {
    roundsSummary.textContent = 'None selected';
  } else if (checked.length === 1) {
    roundsSummary.textContent = `Round ${checked[0]}`;
  } else {
    roundsSummary.textContent = `Rounds ${checked.join(', ')}`;
  }
}

function populateRoundsChecklist(roundCount, singleplayer = false) {
  totalReplayRounds = roundCount;
  isSingleplayerReplay = Boolean(singleplayer);
  roundsChecklist.innerHTML = '';
  roundsDropdownMenu.classList.add('hidden');

  if (singleplayer) {
    roundsDropdownBtn.disabled = true;
    roundsSummary.textContent = 'Solo (1)';
    roundsDropdown.setAttribute('data-tooltip', 'Solo replays (.ttr / 40L / Blitz) only have 1 round.');
    return;
  }

  roundsDropdown.removeAttribute('data-tooltip');
  for (let i = 1; i <= roundCount; i++) {
    const label = document.createElement('label');
    label.className = 'check';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.value = String(i);
    cb.checked = true;
    cb.addEventListener('change', () => {
      updateRoundsSummary();
      updateButtons();
    });
    const span = document.createElement('span');
    span.textContent = `Round ${i}`;
    label.appendChild(cb);
    label.appendChild(span);
    roundsChecklist.appendChild(label);
  }
  roundsDropdownBtn.disabled = roundCount <= 0;
  updateRoundsSummary();
}

roundsDropdownBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  roundsDropdownMenu.classList.toggle('hidden');
});

document.addEventListener('click', (e) => {
  if (!roundsDropdown.contains(e.target)) {
    roundsDropdownMenu.classList.add('hidden');
  }
});

roundsAllBtn.addEventListener('click', () => {
  roundsChecklist.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.checked = true;
  });
  updateRoundsSummary();
  updateButtons();
});

roundsNoneBtn.addEventListener('click', () => {
  roundsChecklist.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
    cb.checked = false;
  });
  updateRoundsSummary();
  updateButtons();
});

function updateButtons() {
  const anyRoundSelected =
    isSingleplayerReplay ||
    totalReplayRounds === 0 ||
    roundsChecklist.querySelectorAll('input[type="checkbox"]:checked').length > 0;
  renderBtn.disabled = busy || !selectedReplayPath || !outputInput.value.trim() || !anyRoundSelected;
  setupBtn.disabled = busy;
  if (fetchReplayBtn) fetchReplayBtn.disabled = busy || !replayIdInput?.value.trim();
  stopBtn.classList.toggle('hidden', !busy);
  stopBtn.disabled = !busy;
}

async function refreshClientStatus() {
  const status = await window.api.getClientStatus();
  cachePathInput.value = status.cacheDir || '';
  if (status.ready) {
    clientBadge.textContent = 'Engine Ready';
    clientBadge.className = 'badge badge-ok';
  } else {
    clientBadge.textContent = 'Setup Needed';
    clientBadge.className = 'badge badge-warn';
  }
}

let outputAutoGenerated = true;

function sanitizeFilenamePart(name) {
  return String(name || '')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1f\s]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function buildSuggestedOutputFilename(info) {
  const players = Array.isArray(info.players) ? info.players.map(sanitizeFilenamePart).filter(Boolean) : [];
  if (!info.singleplayer) {
    const p1 = players[0] || 'Player_1';
    const p2 = players[1] || 'Player_2';
    return `${p1}_vs_${p2}.mp4`;
  }
  const player = players[0] || 'Player';
  const modeLower = String(info.mode || '').toLowerCase();
  const modeMap = {
    zenith: 'Zenith',
    zenithex: 'Zenith',
    '40l': '40lines',
    blitz: 'blitz',
  };
  const modeLabel = modeMap[modeLower] || sanitizeFilenamePart(info.mode || 'solo') || 'solo';
  return `${player}_${modeLabel}.mp4`;
}

function replaceBasename(filePath, newFilename) {
  const idx = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  if (idx === -1) return newFilename;
  return filePath.slice(0, idx + 1) + newFilename;
}

async function loadReplayFile(filePath, outputDirFromPath = null) {
  try {
    const info = await window.api.inspectReplay(filePath);
    selectedReplayPath = info.path;
    metaFile.textContent = info.filename;
    metaPlayers.textContent = info.players.join(' vs ') || 'Unknown';
    metaMode.textContent = `${info.mode} · ${info.roundCount} round${info.roundCount > 1 ? 's' : ''}`;
    metaDuration.textContent = `~${info.estimatedSeconds}s`;
    replayMeta.classList.remove('hidden');

    if (!outputInput.value.trim() || outputAutoGenerated) {
      const basePath = outputDirFromPath || info.path;
      outputInput.value = replaceBasename(basePath, buildSuggestedOutputFilename(info));
      outputAutoGenerated = true;
    }
    populateRoundsChecklist(info.roundCount || 1, Boolean(info.singleplayer));
    const modeLower = String(info.mode || '').toLowerCase();
    const isQp2 = modeLower === 'zenith' || modeLower === 'zenithex';
    if (isQp2) {
      countdownCheck.checked = false;
      countdownCheck.disabled = true;
      countdownLabel.title = 'Countdown cannot be enabled for Quick Play 2 replays.';
    } else {
      if (countdownCheck.disabled) countdownCheck.checked = true;
      countdownCheck.disabled = false;
      countdownLabel.title = '';
    }
    if (info.singleplayer) {
      scoreboardCheck.checked = false;
      scoreboardCheck.disabled = true;
      scoreboardLabel.title = 'Scoreboard cannot be enabled for singleplayer (.ttr) replays.';
    } else {
      if (scoreboardCheck.disabled) scoreboardCheck.checked = true;
      scoreboardCheck.disabled = false;
      scoreboardLabel.title = '';
    }
    statusText.textContent = 'Replay loaded and ready to render.';
    updateButtons();
  } catch (err) {
    statusText.textContent = `Error loading replay: ${err.message}`;
  }
}

async function loadReplayById() {
  const rawId = replayIdInput?.value.trim();
  if (!rawId || busy) return;
  fetchReplayBtn.disabled = true;
  statusText.textContent = 'Downloading replay...';
  try {
    const res = await window.api.fetchReplayById(rawId);
    outputAutoGenerated = true;
    await loadReplayFile(res.path, res.suggestedOutputPath);
  } catch (err) {
    statusText.textContent = `Error downloading replay: ${err.message}`;
  } finally {
    updateButtons();
  }
}

fetchReplayBtn?.addEventListener('click', loadReplayById);
replayIdInput?.addEventListener('input', updateButtons);
replayIdInput?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    loadReplayById();
  }
});

window.api.onProgress((data) => {
  if (data.encoder) encoderBadge.textContent = data.encoder.toUpperCase();
  if (data.stage) statusText.textContent = data.stage;
  if (typeof data.progress === 'number') {
    const pct = Math.round(Math.max(0, Math.min(1, data.progress)) * 100);
    progressBar.style.width = `${pct}%`;
    pctText.textContent = `${pct}%`;
  }
  if (typeof data.frame === 'number') teleFrame.textContent = String(data.frame);
  if (typeof data.renderedSeconds === 'number') teleTime.textContent = `${data.renderedSeconds.toFixed(1)}s`;
  if (data.round) teleRound.textContent = data.totalRounds ? `${data.round}/${data.totalRounds}` : String(data.round);
  if (data.speed) teleSpeed.textContent = `${data.speed.toFixed(2)}x`;
  if (data.previewDataUrl) {
    livePreviewImg.src = data.previewDataUrl;
    livePreviewImg.classList.remove('hidden');
    livePreviewPlaceholder.classList.add('hidden');
  }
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
    outputAutoGenerated = false;
    updateButtons();
  }
});

pickAppearanceBtn.addEventListener('click', async () => {
  const file = await window.api.pickAppearance();
  if (file) appearanceInput.value = file;
});

clearAppearanceBtn.addEventListener('click', () => {
  appearanceInput.value = '';
});

outputInput.addEventListener('input', () => {
  outputAutoGenerated = !outputInput.value.trim();
  updateButtons();
});

renderBtn.addEventListener('click', async () => {
  if (!selectedReplayPath || !outputInput.value.trim()) return;
  busy = true;
  updateButtons();
  openFolderBtn.classList.add('hidden');
  progressBar.style.width = '0%';
  pctText.textContent = '0%';
  teleFrame.textContent = '0';
  teleTime.textContent = '0.0s';
  teleRound.textContent = '-';
  teleSpeed.textContent = '-';
  encoderBadge.textContent = 'RENDERING';
  encoderBadge.classList.add('live');

  const [width, height] = resSelect.value.split('x').map(Number);
  const engineSettings = {
    gridopacity: Number(gridOpacityRange.value) / 100,
    shadowopacity: Number(shadowOpacityRange.value) / 100,
    particles: Number(particlesRange.value) / 100,
    bloom: Number(bloomRange.value) / 100,
    chroma: Number(chromaRange.value) / 100,
    flashwave: Number(flashwaveRange.value) / 100,
    bounciness: Number(bouncinessRange.value) / 100,
    shakiness: Number(shakinessRange.value) / 100,
    actiontext: actionTextSelect.value,
    colorshadow: colorShadowCheck.checked,
    kos: kosCheck.checked,
    fire: fireCheck.checked,
    spin: spinCheck.checked,
    invert: invertCheck.checked,
  };

  try {
    const res = await window.api.startRender({
      replayPath: selectedReplayPath,
      outputPath: outputInput.value.trim(),
      width,
      height,
      fps: Number(fpsSelect.value),
      roundsSpec: getSelectedRoundsSpec(),
      appearancePath: appearanceInput.value.trim(),
      graphicsPreset: graphicsSelect.value,
      encoder: encoderSelect.value,
      bgOpacity: Number(bgOpacityRange.value),
      boardOpacity: Number(boardOpacityRange.value),
      bgmVolume: Number(bgmVolumeRange.value) / 100,
      sfxVolume: Number(sfxVolumeRange.value) / 100,
      engineSettings,
      countdown: countdownCheck.checked,
      showProfile: profileCheck.checked,
      showScoreboard: scoreboardCheck.checked,
      showHeader: headerCheck.checked,
      splitRounds: splitRoundsCheck.checked,
    });
    lastOutputPath = res.outputPath;
    await refreshClientStatus();
    teleFrame.textContent = String(res.frames);
    teleTime.textContent = `${res.durationSec.toFixed(1)}s`;
    encoderBadge.textContent = 'DONE';
    encoderBadge.classList.remove('live');
    statusText.textContent = `Done! Saved ${res.frames} frames (${res.durationSec.toFixed(1)}s).`;
    openFolderBtn.classList.remove('hidden');
  } catch (err) {
    encoderBadge.textContent = 'STOPPED';
    encoderBadge.classList.remove('live');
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
