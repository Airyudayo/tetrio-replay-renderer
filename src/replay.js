const fs = require('node:fs/promises');
const path = require('node:path');

/**
 * Parse a .ttr (singleplayer) or .ttrm (multiplayer) TETR.IO replay file.
 */
async function readReplay(filePath) {
  const absPath = path.resolve(filePath);
  const rawText = await fs.readFile(absPath, 'utf8');
  let replay;
  try {
    replay = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid replay JSON in ${path.basename(absPath)}: ${err.message}`);
  }

  if (!replay || typeof replay !== 'object') {
    throw new Error('Replay file is not a valid JSON object.');
  }

  // .ttrm has `replay.replay.rounds` or `replay.rounds`; .ttr has `replay.replay` (single game) or `endcontext`
  const isMultiplayer = Array.isArray(replay.replay?.rounds) || Array.isArray(replay.rounds);
  const singleplayer = !isMultiplayer;

  let rounds = [];
  let players = [];
  let mode = replay.gamemode || replay.game?.gamemode || (singleplayer ? 'solo' : 'versus');

  if (singleplayer) {
    const events = replay.replay?.events || replay.events || [];
    const lastFrame = Math.max(
      Number(replay.replay?.frames) || 0,
      events.reduce((max, ev) => Math.max(max, Number(ev?.frame) || 0), 0)
    );
    const username =
      replay.user?.username ||
      replay.users?.[0]?.username ||
      replay.endcontext?.user?.username ||
      replay.replay?.options?.username ||
      'Player';
    players = [username];
    rounds = [{
      index: 1,
      frames: lastFrame,
      durationSec: Math.ceil(lastFrame / 60) + 6,
    }];
  } else {
    const rawRounds = replay.replay?.rounds || replay.rounds || [];
    if (rawRounds.length === 0) {
      throw new Error('Multiplayer replay contains no rounds.');
    }
    const leaderboard = replay.replay?.leaderboard || replay.leaderboard || [];
    players = leaderboard.map((p) => p.username || p.user?.username || 'Player').filter(Boolean);
    if (players.length === 0 && Array.isArray(rawRounds[0])) {
      players = rawRounds[0].map((entry) => entry.username || entry.id || 'Player');
    }

    rounds = rawRounds.map((roundEntries, idx) => {
      const entries = Array.isArray(roundEntries) ? roundEntries : [roundEntries];
      let maxFrame = 0;
      for (const entry of entries) {
        const events = entry?.replay?.events || entry?.events || [];
        for (const ev of events) {
          const f = Number(ev?.frame) || 0;
          if (f > maxFrame) maxFrame = f;
        }
      }
      return {
        index: idx + 1,
        frames: maxFrame,
        durationSec: Math.ceil(maxFrame / 60) + 10,
      };
    });
  }

  const totalFrames = rounds.reduce((sum, r) => sum + r.frames, 0);
  const estimatedSeconds = rounds.reduce((sum, r) => sum + r.durationSec, 0) + 5;

  // Compute cumulative scoreboard for multiplayer matches
  let scoreboard = null;
  if (!singleplayer) {
    const rawRounds = replay.replay?.rounds || replay.rounds || [];
    const leaderboard = replay.replay?.leaderboard || replay.leaderboard || [];
    const p1Name = (players[0] || 'PLAYER 1').toUpperCase();
    const p2Name = (players[1] || 'PLAYER 2').toUpperCase();
    const maxWins = Math.max(0, ...leaderboard.map((p) => Number(p.wins) || 0));
    const modeLabel = mode === 'league' ? 'TETRA LEAGUE' : String(mode || 'VERSUS').toUpperCase();
    const title = maxWins > 0 ? `${modeLabel} FT${maxWins}` : modeLabel;

    let s1 = 0;
    let s2 = 0;
    const perRound = [];
    for (const roundEntries of rawRounds) {
      const entries = Array.isArray(roundEntries) ? roundEntries : [roundEntries];
      perRound.push({ s1, s2 });
      const e1 = entries.find((e) => (e.username || '').toUpperCase() === p1Name) || entries[0];
      const e2 = entries.find((e) => (e.username || '').toUpperCase() === p2Name) || entries[1];
      if (e1?.alive && !e2?.alive) s1++;
      else if (e2?.alive && !e1?.alive) s2++;
    }

    const lb1 = leaderboard.find((p) => (p.username || p.user?.username || '').toUpperCase() === p1Name) || leaderboard[0];
    const lb2 = leaderboard.find((p) => (p.username || p.user?.username || '').toUpperCase() === p2Name) || leaderboard[1];
    const winner = s1 > s2 ? p1Name : s2 > s1 ? p2Name : ((lb1?.wins || 0) >= (lb2?.wins || 0) ? p1Name : p2Name);

    scoreboard = {
      title,
      p1Name,
      p2Name,
      perRound,
      final: {
        s1,
        s2,
        winner,
        winnerSide: winner === p1Name ? 1 : 2,
        p1Stats: {
          apm: lb1?.stats?.apm ?? null,
          pps: lb1?.stats?.pps ?? null,
          vs: lb1?.stats?.vsscore ?? null,
        },
        p2Stats: {
          apm: lb2?.stats?.apm ?? null,
          pps: lb2?.stats?.pps ?? null,
          vs: lb2?.stats?.vsscore ?? null,
        },
      },
    };
  }

  return {
    path: absPath,
    filename: path.basename(absPath),
    singleplayer,
    mode,
    players,
    rounds,
    roundCount: rounds.length,
    totalFrames,
    estimatedSeconds,
    scoreboard,
    replay,
  };
}

/**
 * Parse a .ttc (TETR.IO config) or .tpse (TETR.IO PLUS pack) appearance file.
 */
async function readAppearanceFile(filePath) {
  if (!filePath) return null;
  const absPath = path.resolve(filePath);
  const ext = path.extname(absPath).toLowerCase();
  const raw = await fs.readFile(absPath, 'utf8');
  const data = JSON.parse(raw);

  if (ext === '.ttc') {
    return {
      type: 'ttc',
      video: data.video || null,
      audio: data.audio || null,
      assets: {},
    };
  }

  if (ext === '.tpse') {
    const assets = {};
    const decodeDataUrl = (val) => {
      if (typeof val !== 'string') return null;
      const m = val.match(/^data:([^;]+);base64,(.+)$/);
      if (!m) return null;
      return { contentType: m[1], body: Buffer.from(m[2], 'base64') };
    };

    const skinMap = {
      skin: '/res/skins/minos/tetrio.png',
      ghost: '/res/skins/ghost/tetrio.png',
      skinAnim: '/res/skins/minos/connected.png',
      ghostAnim: '/res/skins/ghost/connected.png',
    };
    for (const [key, urlPath] of Object.entries(skinMap)) {
      const decoded = decodeDataUrl(data[key]);
      if (decoded) assets[urlPath] = decoded;
    }

    if (Array.isArray(data.backgrounds) && data.backgrounds.length > 0) {
      const bg = decodeDataUrl(data.backgrounds[0]?.data || data.backgrounds[0]);
      if (bg) assets['/res/bg/1.jpg'] = bg;
    }

    return {
      type: 'tpse',
      video: null,
      audio: null,
      assets,
    };
  }

  throw new Error(`Unsupported appearance file format: ${ext} (expected .ttc or .tpse)`);
}

function parseRoundSelection(spec, roundCount) {
  if (!spec || String(spec).trim() === '' || String(spec).trim().toLowerCase() === 'all') {
    return null;
  }
  const selected = new Set();
  for (const part of String(spec).split(',')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const range = trimmed.match(/^(\d+)\s*-\s*(\d+)$/);
    if (range) {
      const start = Number(range[1]);
      const end = Number(range[2]);
      for (let i = Math.min(start, end); i <= Math.max(start, end); i++) {
        if (i >= 1 && i <= roundCount) selected.add(i);
      }
    } else {
      const num = Number(trimmed);
      if (Number.isInteger(num) && num >= 1 && num <= roundCount) {
        selected.add(num);
      }
    }
  }
  return selected.size > 0 ? [...selected].sort((a, b) => a - b) : null;
}

module.exports = {
  readReplay,
  readAppearanceFile,
  parseRoundSelection,
};

