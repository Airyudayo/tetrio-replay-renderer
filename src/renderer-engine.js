const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { BrowserWindow, session, ipcMain } = require('electron');
const { installOfflineClientProtocol, hasPreparedClient, prepareClient } = require('./client-cache');
const { HIDE_REPLAY_UI_CSS } = require('./client-patcher');
const { readReplay, readAppearanceFile, parseRoundSelection } = require('./replay');

function formatTimeAgo(iso) {
  if (!iso) return '';
  const diffMs = Math.max(0, Date.now() - new Date(iso).getTime());
  const mins = Math.floor(diffMs / 60000);
  if (mins < 60) return `${Math.max(1, mins)} MINUTE${mins === 1 ? '' : 'S'} AGO`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs} HOUR${hrs === 1 ? '' : 'S'} AGO`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days} DAY${days === 1 ? '' : 'S'} AGO`;
  const months = Math.floor(days / 30);
  if (months < 12) return `${months} MONTH${months === 1 ? '' : 'S'} AGO`;
  const years = Math.floor(days / 365);
  return `${years} YEAR${years === 1 ? '' : 'S'} AGO`;
}

function formatSprintTime(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return null;
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return {
    main: `${mins}:${String(secs).padStart(2, '0')}`,
    dec: `.${String(millis).padStart(3, '0')}`,
  };
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildProfileCardHtml(p) {
  const rankKey = p.rank ? p.rank.toLowerCase() : 'z';
  const flagHtml = p.country
    ? `<img class="flag" src="https://tetr.io/res/flags/${escapeHtml(p.country.toLowerCase())}.svg" alt="">`
    : '';
  const avatarHtml = p.avatarDataUrl
    ? `<img class="av" src="${p.avatarDataUrl}" alt="">`
    : `<div class="av av-fallback">${escapeHtml(p.username[0] || '?')}</div>`;

  const subParts = [];
  if (p.joinedAgo) subParts.push(`JOINED ${p.joinedAgo}`);
  if (p.friendCount > 0) subParts.push(`♥ ${p.friendCount}`);
  const subText = subParts.join(' · ') || 'TETR.IO PLAYER';

  const leagueValue = p.league?.tr != null
    ? `<img class="rank-img" src="https://tetr.io/res/league-ranks/${escapeHtml(rankKey)}.png" alt=""><span class="big-num">${Math.round(p.league.tr)}</span><span class="unit">TR</span>`
    : `<span class="big-num muted">UNRANKED</span>`;
  const leagueStats = p.league?.apm != null
    ? `${p.league.apm.toFixed(2)} <span class="lbl">APM</span> ${p.league.pps.toFixed(2)} <span class="lbl">PPS</span> ${p.league.vs.toFixed(2)} <span class="lbl">VS</span>`
    : 'NO LEAGUE DATA';

  const sprintFmt = formatSprintTime(p.sprint?.finalTimeMs);
  const sprintValue = sprintFmt
    ? `<span class="big-num">${sprintFmt.main}</span><span class="dec">${sprintFmt.dec}</span>`
    : `<span class="big-num muted">---</span>`;

  const blitzValue = p.blitz?.score != null
    ? `<span class="big-num">${Math.round(p.blitz.score).toLocaleString('en-US')}</span>`
    : `<span class="big-num muted">---</span>`;

  const qpAlt = p.zenith?.altitude != null ? p.zenith.altitude : null;
  const qpValue = qpAlt != null
    ? `<span class="big-num">${Math.floor(qpAlt).toLocaleString('en-US')}</span><span class="dec">.${Math.floor((qpAlt % 1) * 10)}</span><span class="unit"> M</span>`
    : `<span class="big-num muted">---</span>`;

  const renderRanks = (localRank, globalRank) => {
    const parts = [];
    if (localRank > 0 && p.country) {
      parts.push(`<span class="rk-local">${flagHtml} Nº${localRank.toLocaleString('en-US')}</span>`);
    }
    if (globalRank > 0) {
      parts.push(`<span class="rk-global">Nº${globalRank.toLocaleString('en-US')}</span>`);
    }
    return parts.join('');
  };

  return `<!DOCTYPE html><html><head><base href="https://tetr.io/"><style>
    @font-face { font-family: 'HUN'; src: url('/res/font/hun2.ttf?v=11'); }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 860px; height: 390px; background: transparent; overflow: hidden; font-family: 'HUN', sans-serif; color: #b8e3c0; }
    .card {
      position: relative; width: 844px; margin: 12px 8px 4px;
      background: rgba(20, 38, 24, 0.94);
      border: 1.5px solid rgba(116, 186, 130, 0.45);
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.65);
      padding: 12px 16px 14px;
    }
    .header { display: flex; align-items: flex-start; gap: 14px; margin-bottom: 10px; }
    .av { width: 72px; height: 72px; border-radius: 4px; object-fit: cover; border: 1.5px solid rgba(116, 186, 130, 0.35); background: #0d1610; margin-top: -18px; box-shadow: 0 4px 14px rgba(0,0,0,0.6); }
    .av-fallback { display: flex; align-items: center; justify-content: center; font-size: 32px; font-weight: 900; color: #d4f5da; }
    .title-col { flex: 1; min-width: 0; }
    .name-row { display: flex; align-items: center; gap: 10px; }
    .username { font-size: 34px; font-weight: 900; letter-spacing: 0.04em; color: #c7f0cf; line-height: 1; }
    .name-row .flag { width: 24px; height: 16px; border-radius: 2px; object-fit: cover; }
    .sub-row { font-size: 12px; font-weight: 700; color: #79a382; letter-spacing: 0.05em; margin-top: 4px; }
    .meta-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .lvl-badge { display: inline-flex; align-items: center; background: linear-gradient(90deg, #b8c4bc, #e3ece6); color: #162219; font-size: 15px; font-weight: 900; padding: 2px 10px; border-radius: 2px; }
    .right-pills { display: flex; gap: 6px; }
    .pill { background: rgba(12, 22, 15, 0.85); border: 1px solid rgba(116, 186, 130, 0.28); padding: 3px 10px; font-size: 14px; font-weight: 700; color: #b8e3c0; border-radius: 2px; }
    .pill span { color: #6f9477; font-size: 11px; }
    .grid3 { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 8px; }
    .subcard { background: rgba(12, 23, 15, 0.82); border: 1px solid rgba(116, 186, 130, 0.2); padding: 8px 10px 7px; text-align: center; }
    .subcard-top { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 700; color: #769c7f; margin-bottom: 6px; }
    .rks { display: flex; align-items: center; gap: 6px; font-size: 11px; }
    .rk-local { display: inline-flex; align-items: center; gap: 3px; color: #9fc7a7; }
    .rk-local .flag { width: 14px; height: 10px; }
    .rk-global { background: rgba(116, 186, 130, 0.16); color: #cdebd3; padding: 1px 5px; border-radius: 2px; }
    .val-row { display: flex; align-items: baseline; justify-content: center; gap: 3px; min-height: 36px; margin-bottom: 6px; }
    .rank-img { width: 32px; height: 32px; object-fit: contain; align-self: center; margin-right: 4px; }
    .big-num { font-size: 32px; font-weight: 900; color: #e2f8e6; line-height: 1; }
    .big-num.muted { font-size: 20px; color: #5f8066; }
    .dec { font-size: 20px; font-weight: 900; color: #bfe8c6; }
    .unit { font-size: 18px; font-weight: 700; color: #8bb593; }
    .foot-line { border-top: 1px solid rgba(116, 186, 130, 0.18); padding-top: 5px; font-size: 12px; font-weight: 700; color: #cdebd3; letter-spacing: 0.03em; }
    .foot-line .lbl { color: #6f9477; font-size: 10px; margin-right: 4px; }
    .qp-wrap { display: flex; justify-content: center; }
    .qp-wrap .subcard { width: 340px; }
  </style></head><body>
    <div class="card">
      <div class="header">
        ${avatarHtml}
        <div class="title-col">
          <div class="name-row"><span class="username">${escapeHtml(p.username)}</span>${flagHtml}</div>
          <div class="sub-row">${escapeHtml(subText)}</div>
        </div>
      </div>
      <div class="meta-row">
        <div class="lvl-badge">${p.xpLevel ? `LVL ${p.xpLevel}` : 'PLAYER'}</div>
        <div class="right-pills">
          ${p.ar ? `<div class="pill">${p.ar} <span>AR</span></div>` : ''}
          ${p.gametimeHours != null ? `<div class="pill">${p.gametimeHours}<span>H</span></div>` : ''}
        </div>
      </div>
      <div class="grid3">
        <div class="subcard">
          <div class="subcard-top"><span>TETRA LEAGUE</span><div class="rks">${renderRanks(p.league?.standingLocal, p.league?.standing)}</div></div>
          <div class="val-row">${leagueValue}</div>
          <div class="foot-line">${leagueStats}</div>
        </div>
        <div class="subcard">
          <div class="subcard-top"><span>40 LINES</span><div class="rks">${renderRanks(p.sprint?.standingLocal, p.sprint?.standing)}</div></div>
          <div class="val-row">${sprintValue}</div>
          <div class="foot-line">${escapeHtml(p.sprint?.ago || '---')}</div>
        </div>
        <div class="subcard">
          <div class="subcard-top"><span>BLITZ</span><div class="rks">${renderRanks(p.blitz?.standingLocal, p.blitz?.standing)}</div></div>
          <div class="val-row">${blitzValue}</div>
          <div class="foot-line">${escapeHtml(p.blitz?.ago || '---')}</div>
        </div>
      </div>
      <div class="qp-wrap">
        <div class="subcard">
          <div class="subcard-top"><span>QUICK PLAY</span></div>
          <div class="val-row">${qpValue}</div>
          <div class="foot-line">${escapeHtml(p.zenith?.ago || '---')}</div>
        </div>
      </div>
    </div>
  </body></html>`;
}

async function renderProfileCardPng(ses, profileData) {
  let cardWin = null;
  try {
    cardWin = new BrowserWindow({
      width: 860,
      height: 390,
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
    cardWin.webContents.on('paint', (_e, _dirty, image) => {
      if (image && !image.isEmpty()) latestImage = image;
    });
    const html = buildProfileCardHtml(profileData);
    await cardWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`, {
      baseURLForDataURL: 'https://tetr.io/',
    });
    await cardWin.webContents.executeJavaScript('document.fonts.ready.then(() => new Promise(r => setTimeout(r, 120)))').catch(() => {});
    cardWin.webContents.invalidate();
    for (let i = 0; i < 15; i++) {
      if (latestImage) break;
      await new Promise((r) => setTimeout(r, 40));
    }
    if (!latestImage || latestImage.isEmpty()) return null;
    return latestImage.toDataURL();
  } catch {
    return null;
  } finally {
    try {
      if (cardWin && !cardWin.isDestroyed()) cardWin.destroy();
    } catch {}
  }
}

async function fetchPlayerProfiles(players, ses) {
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
        const [uRes, sRes] = await Promise.all([
          fetch(`https://ch.tetr.io/api/users/${slug}`, { headers, signal: AbortSignal.timeout(3500) }),
          fetch(`https://ch.tetr.io/api/users/${slug}/summaries`, { headers, signal: AbortSignal.timeout(3500) }),
        ]);
        if (!uRes.ok) return null;
        const uJson = await uRes.json();
        if (!uJson?.success || !uJson.data) return null;
        const u = uJson.data;
        let summaries = {};
        if (sRes.ok) {
          const sJson = await sRes.json().catch(() => null);
          if (sJson?.success && sJson.data) summaries = sJson.data;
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
        const lg = summaries.league || null;
        const rank = lg?.rank && lg.rank !== 'z' ? String(lg.rank).toLowerCase() : null;
        const s40 = summaries['40l'] || null;
        const bl = summaries.blitz || null;
        const zn = summaries.zenith || null;
        const znRec = zn?.record || zn?.best?.record || null;

        const profileData = {
          username: String(u.username || name).toUpperCase(),
          country: u.country ? String(u.country).toUpperCase() : null,
          joinedAgo: formatTimeAgo(u.ts),
          friendCount: Number(u.friend_count) || 0,
          xpLevel: typeof u.xp === 'number' && u.xp > 0 ? Math.floor(Math.pow(u.xp / 500, 0.4) + 1) : null,
          ar: Number(u.ar) || 0,
          gametimeHours: typeof u.gametime === 'number' && u.gametime > 0 ? Math.round(u.gametime / 3600) : null,
          avatarDataUrl,
          rank: rank ? rank.toUpperCase() : null,
          league: lg
            ? {
                tr: typeof lg.tr === 'number' && lg.tr > 0 ? lg.tr : null,
                apm: typeof lg.apm === 'number' ? lg.apm : null,
                pps: typeof lg.pps === 'number' ? lg.pps : null,
                vs: typeof lg.vs === 'number' ? lg.vs : null,
                standing: lg.standing > 0 ? lg.standing : 0,
                standingLocal: lg.standing_local > 0 ? lg.standing_local : 0,
              }
            : null,
          sprint: s40?.record
            ? {
                finalTimeMs: s40.record.results?.stats?.finaltime,
                standing: s40.rank > 0 ? s40.rank : 0,
                standingLocal: s40.rank_local > 0 ? s40.rank_local : 0,
                ago: formatTimeAgo(s40.record.ts),
              }
            : null,
          blitz: bl?.record
            ? {
                score: bl.record.results?.stats?.score,
                standing: bl.rank > 0 ? bl.rank : 0,
                standingLocal: bl.rank_local > 0 ? bl.rank_local : 0,
                ago: formatTimeAgo(bl.record.ts),
              }
            : null,
          zenith: znRec
            ? {
                altitude: znRec.results?.stats?.zenith?.altitude,
                ago: formatTimeAgo(znRec.ts),
              }
            : null,
        };
        const cardDataUrl = await renderProfileCardPng(ses, profileData);
        return { ...profileData, cardDataUrl };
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

  onProgress({ stage: 'Fetching player profiles...', progress: 0.025 });
  const playerProfiles = await fetchPlayerProfiles(parsed.players, ses);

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

