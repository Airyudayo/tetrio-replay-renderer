const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { BrowserWindow, session, net } = require('electron');
const { patchTetrioClient } = require('./client-patcher');
const { readReplay } = require('./replay');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function isAllowedTetrioUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    return u.protocol === 'https:' && (u.hostname === 'tetr.io' || u.hostname.endsWith('.tetr.io'));
  } catch {
    return false;
  }
}

async function validatePreparedClient(cacheDir) {
  const manifestPath = path.join(cacheDir, 'manifest.json');
  const raw = await fs.readFile(manifestPath, 'utf8');
  const manifest = JSON.parse(raw);

  if (
    manifest.format !== 1 ||
    !manifest.entries ||
    typeof manifest.game !== 'string' ||
    !manifest.entries[manifest.game] ||
    !manifest.entries['GET https://tetr.io/']
  ) {
    throw new Error('Incomplete TETR.IO client cache.');
  }

  const checked = new Set();
  for (const [key, entry] of Object.entries(manifest.entries)) {
    if (!key.startsWith('GET ') || !isAllowedTetrioUrl(key.slice(4))) {
      throw new Error(`Invalid cached URL key: ${key}`);
    }
    if (checked.has(entry.hash)) continue;
    const body = await fs.readFile(path.join(cacheDir, 'objects', entry.hash));
    if (sha256(body) !== entry.hash) {
      throw new Error(`Corrupt cached object: ${entry.hash}`);
    }
    checked.add(entry.hash);
  }

  const gameEntry = manifest.entries[manifest.game];
  const gameSource = await fs.readFile(path.join(cacheDir, 'objects', gameEntry.hash), 'utf8');
  patchTetrioClient(gameSource);
  return manifest;
}

async function hasPreparedClient(cacheDir) {
  try {
    await validatePreparedClient(cacheDir);
    return true;
  } catch {
    return false;
  }
}

/**
 * Downloads and caches TETR.IO's web client into cacheDir using a hidden Electron BrowserWindow.
 * Optionally loads a replay file so all audio/skin/background assets needed by that replay are cached.
 */
async function prepareClient({ cacheDir, replayPath = null, onProgress = () => {} }) {
  const absCache = path.resolve(cacheDir);
  await fs.mkdir(path.dirname(absCache), { recursive: true });
  const staging = await fs.mkdtemp(path.join(path.dirname(absCache), '.prepare-tetrio-'));
  const objectsDir = path.join(staging, 'objects');
  await fs.mkdir(objectsDir, { recursive: true });

  const manifest = {
    format: 1,
    created: new Date().toISOString(),
    game: 'GET https://tetr.io/js/tetrio.js',
    entries: {},
  };

  let bytesDownloaded = 0;
  let filesCount = 0;

  async function saveAsset(url, bodyBuffer, contentType, status = 200) {
    if (status !== 200 || !isAllowedTetrioUrl(url)) return;
    const hash = sha256(bodyBuffer);
    await fs.writeFile(path.join(objectsDir, hash), bodyBuffer);
    const key = `GET ${url}`;
    if (!manifest.entries[key]) {
      bytesDownloaded += bodyBuffer.length;
      filesCount++;
    }
    manifest.entries[key] = {
      hash,
      status,
      type: contentType || 'application/octet-stream',
    };
  }

  const setupPartition = `tetrio-setup-${Date.now()}`;
  const ses = session.fromPartition(setupPartition, { cache: false });

  // Block WebSockets during setup
  ses.webRequest.onBeforeRequest({ urls: ['wss://*/*', 'ws://*/*'] }, (_details, cb) => {
    cb({ cancel: true });
  });

  // Intercept and cache all https://tetr.io/* GET requests using Node fetch / net
  const { net } = require('electron');
  ses.protocol.handle('https', async (request) => {
    const url = request.url;
    if (!isAllowedTetrioUrl(url)) {
      return new Response('Blocked', { status: 403 });
    }

    const res = await net.fetch(url, {
      method: request.method,
      bypassCustomProtocolHandlers: true,
    });
    const status = res.status;
    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const arrayBuf = await res.arrayBuffer();
    const buf = Buffer.from(arrayBuf);

    if (request.method === 'GET' && status === 200) {
      const parsed = new URL(url);
      if (parsed.pathname === '/js/tetrio.js') {
        manifest.game = `GET ${url}`;
        await saveAsset(url, buf, 'application/javascript', 200);
        const patched = patchTetrioClient(buf.toString('utf8'));
        onProgress({ stage: 'Patched TETR.IO engine', progress: 0.25, files: filesCount, bytes: bytesDownloaded });
        return new Response(patched, {
          status: 200,
          headers: { 'content-type': 'application/javascript', 'access-control-allow-origin': '*' },
        });
      }
      await saveAsset(url, buf, contentType, status);
      onProgress({ stage: `Downloading assets (${filesCount} files)`, progress: Math.min(0.6, 0.1 + filesCount * 0.005), files: filesCount, bytes: bytesDownloaded });
    }

    const headers = new Headers(res.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    return new Response(buf, { status, headers });
  });

  const win = new BrowserWindow({
    width: 1920,
    height: 1080,
    show: false,
    webPreferences: {
      session: ses,
      contextIsolation: false,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  try {
    onProgress({ stage: 'Connecting to https://tetr.io...', progress: 0.05, files: 0, bytes: 0 });
    win.webContents.on('dom-ready', () => {
      win.webContents.executeJavaScript('window.__offlineMode = true;').catch(() => {});
    });

    await win.loadURL('https://tetr.io/');
    onProgress({ stage: 'Initializing TETR.IO client...', progress: 0.35, files: filesCount, bytes: bytesDownloaded });

    // Wait for DEVHOOK_LOAD_REPLAY_RAW and click #entry_button if visible
    for (let i = 0; i < 90; i++) {
      const ready = await win.webContents.executeJavaScript(`(() => {
        const btn = document.getElementById('entry_button');
        if (btn && btn.offsetParent !== null) btn.click();
        const preload = document.getElementById('preload');
        return typeof window.DEVHOOK_LOAD_REPLAY_RAW === 'function' &&
          preload && preload.classList.contains('ready') && preload.classList.contains('hidden');
      })()`);
      if (ready) break;
      await new Promise((r) => setTimeout(r, 500));
    }

    onProgress({ stage: 'Caching textures, fonts & audio...', progress: 0.65, files: filesCount, bytes: bytesDownloaded });

    if (replayPath) {
      const parsedReplay = await readReplay(replayPath);
      const rawJson = JSON.stringify({ ...parsedReplay.replay, id: null, shortid: null });
      const filename = parsedReplay.singleplayer ? 'input.ttr' : 'input.ttrm';
      await win.webContents.executeJavaScript(`(() => {
        const data = new DataTransfer();
        data.items.add(new File([${JSON.stringify(rawJson)}], ${JSON.stringify(filename)}, { type: 'application/json' }));
        document.getElementById('menus').dispatchEvent(new DragEvent('drop', { bubbles: true, dataTransfer: data }));
      })()`);

      const selector = parsedReplay.singleplayer ? '#watchreplay_results' : '#multilog .multilog_result';
      for (let i = 0; i < 30; i++) {
        const clicked = await win.webContents.executeJavaScript(`(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (el) { el.click(); return true; }
          return false;
        })()`);
        if (clicked) break;
        await new Promise((r) => setTimeout(r, 300));
      }

      // Let replay start briefly so BGM/SFX assets get fetched
      await new Promise((r) => setTimeout(r, 4000));
    } else {
      await new Promise((r) => setTimeout(r, 2500));
    }

    onProgress({ stage: 'Finalizing local cache...', progress: 0.9, files: filesCount, bytes: bytesDownloaded });
    // Preserve previously cached static media/background tiles (/res/panelsoil/, /res/bgm/, /res/sfx/)
    try {
      const prevManifest = JSON.parse(await fs.readFile(path.join(absCache, 'manifest.json'), 'utf8'));
      for (const [k, entry] of Object.entries(prevManifest?.entries || {})) {
        if (manifest.entries[k] || !entry?.hash) continue;
        if (!/\/res\/(panelsoil|bgm|sfx)\//.test(k)) continue;
        const srcObj = path.join(absCache, 'objects', entry.hash);
        const dstObj = path.join(objectsDir, entry.hash);
        try {
          await fs.copyFile(srcObj, dstObj);
          manifest.entries[k] = entry;
        } catch {}
      }
    } catch {}
    await fs.writeFile(path.join(staging, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8');
    await validatePreparedClient(staging);

    // Atomically swap staging -> cacheDir
    const backup = `${absCache}.backup-${Date.now()}`;
    let hadOld = false;
    try {
      await fs.rename(absCache, backup);
      hadOld = true;
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    try {
      await fs.rename(staging, absCache);
    } catch (err) {
      if (hadOld) await fs.rename(backup, absCache).catch(() => {});
      throw err;
    }
    if (hadOld) {
      await fs.rm(backup, { recursive: true, force: true }).catch(() => {});
    }

    onProgress({ stage: 'TETR.IO client ready!', progress: 1, files: filesCount, bytes: bytesDownloaded });
    return manifest;
  } finally {
    if (!win.isDestroyed()) win.destroy();
    await fs.rm(staging, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * Installs an offline-only HTTPS protocol handler on an Electron session serving from cacheDir.
 */
async function installOfflineClientProtocol(ses, cacheDir, { appearance = null, graphicsPreset = null, videoOverrides = null } = {}) {
  const manifest = await validatePreparedClient(cacheDir);
  const entries = new Map(Object.entries(manifest.entries));
  const byPath = new Map();
  for (const [key, entry] of entries) {
    const spaceIdx = key.indexOf(' ');
    const url = new URL(key.slice(spaceIdx + 1));
    byPath.set(`${key.slice(0, spaceIdx)} ${url.origin}${url.pathname}`, entry);
  }

  const bodyCache = new Map();
  async function getBody(entry) {
    if (!bodyCache.has(entry.hash)) {
      const buf = await fs.readFile(path.join(cacheDir, 'objects', entry.hash));
      bodyCache.set(entry.hash, buf);
    }
    return bodyCache.get(entry.hash);
  }

  // Serialize manifest.json writes and limit concurrent live fetches to avoid rate-limits/races
  let manifestWriteChain = Promise.resolve();
  let manifestWriteScheduled = false;
  function scheduleManifestWrite() {
    if (manifestWriteScheduled) return;
    manifestWriteScheduled = true;
    manifestWriteChain = manifestWriteChain.then(async () => {
      await new Promise((r) => setTimeout(r, 150));
      manifestWriteScheduled = false;
      await fs.writeFile(path.join(cacheDir, 'manifest.json'), JSON.stringify(manifest, null, 2), 'utf8').catch(() => {});
    });
  }

  const MAX_CONCURRENT_FETCHES = 6;
  let activeFetches = 0;
  const fetchQueue = [];
  const inflightFetches = new Map();
  function withFetchSlot(fn) {
    return new Promise((resolve, reject) => {
      const run = () => {
        activeFetches++;
        Promise.resolve()
          .then(fn)
          .then(resolve, reject)
          .finally(() => {
            activeFetches--;
            const next = fetchQueue.shift();
            if (next) next();
          });
      };
      if (activeFetches < MAX_CONCURRENT_FETCHES) run();
      else fetchQueue.push(run);
    });
  }

  ses.webRequest.onBeforeRequest({ urls: ['wss://*/*', 'ws://*/*'] }, (_details, cb) => {
    cb({ cancel: true });
  });

  ses.protocol.handle('https', async (request) => {
    const url = new URL(request.url);
    if (!isAllowedTetrioUrl(request.url)) {
      return new Response('', { status: 403 });
    }

    // Custom .tpse asset override
    if (request.method === 'GET' && appearance?.assets?.[url.pathname]) {
      const custom = appearance.assets[url.pathname];
      return new Response(custom.body, {
        status: 200,
        headers: { 'content-type': custom.contentType, 'access-control-allow-origin': '*' },
      });
    }

    if (request.method === 'GET' && url.origin === 'https://tetr.io') {
      const resolveMatch = url.pathname.match(/^\/api\/users\/([^/]+)\/resolve$/);
      if (resolveMatch) {
        try {
          const target = decodeURIComponent(resolveMatch[1]).toLowerCase();
          const res = await net.fetch(`https://ch.tetr.io/api/users/${encodeURIComponent(target)}`, {
            bypassCustomProtocolHandlers: true,
            signal: AbortSignal.timeout(4000),
          });
          const data = res.ok ? await res.json() : null;
          if (data?.success && data?.data?._id) {
            return new Response(JSON.stringify({ success: true, _id: data.data._id }), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          console.error('[client-cache] resolve failed:', res.status, target);
        } catch (err) {
          console.error('[client-cache] resolve error:', err);
        }
        return new Response(JSON.stringify({ success: false, error: 'User not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      const userMatch = url.pathname.match(/^\/api\/users\/([^/]+)$/);
      if (userMatch) {
        try {
          const target = decodeURIComponent(userMatch[1]).toLowerCase();
          const [uRes, sRes] = await Promise.all([
            net.fetch(`https://ch.tetr.io/api/users/${encodeURIComponent(target)}`, {
              bypassCustomProtocolHandlers: true,
              signal: AbortSignal.timeout(4000),
            }),
            net.fetch(`https://ch.tetr.io/api/users/${encodeURIComponent(target)}/summaries`, {
              bypassCustomProtocolHandlers: true,
              signal: AbortSignal.timeout(4000),
            }),
          ]);
          const uJson = uRes.ok ? await uRes.json() : null;
          const sJson = sRes.ok ? await sRes.json() : null;
          if (uJson?.success && uJson?.data) {
            const u = uJson.data;
            const s = sJson?.success && sJson?.data ? sJson.data : {};
            const achList = Array.isArray(s.achievements) ? s.achievements : [];
            const featuredAchievements = Array.isArray(u.achievements)
              ? u.achievements
                  .map((item) => (typeof item === 'number' ? achList.find((a) => a.k === item) : item))
                  .filter(Boolean)
              : [];
            const payload = {
              success: true,
              user: {
                ...u,
                achievements: featuredAchievements,
                friendCount: u.friend_count || 0,
                oldusernames: u.oldusernames || [],
                league: s.league || null,
                records: {
                  '40l': s['40l'] || null,
                  blitz: s.blitz || null,
                  zenith: s.zenith || null,
                  zenithex: s.zenithex || null,
                },
              },
            };
            return new Response(JSON.stringify(payload), {
              status: 200,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          console.error('[client-cache] user failed:', uRes.status, sRes.status, target);
        } catch (err) {
          console.error('[client-cache] user error:', err);
        }
        return new Response(JSON.stringify({ success: false, error: 'User not found' }), {
          status: 404,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.pathname.startsWith('/user-content/')) {
        try {
          return await net.fetch(url.href, {
            bypassCustomProtocolHandlers: true,
            signal: AbortSignal.timeout(3500),
          });
        } catch {
          return new Response('', { status: 404 });
        }
      }
    }

    const key = `${request.method} ${url.href}`;
    let entry = entries.get(key) || byPath.get(`${request.method} ${url.origin}${url.pathname}`);
    if (!entry && request.method === 'GET') {
      const fetchKey = url.href;
      if (!inflightFetches.has(fetchKey)) {
        inflightFetches.set(
          fetchKey,
          withFetchSlot(async () => {
            const { net } = require('electron');
            const timeoutMs = url.pathname.startsWith('/api/') ? 3000 : 30000;
            const maxAttempts = url.pathname.startsWith('/api/') ? 1 : 3;
            for (let attempt = 0; attempt < maxAttempts; attempt++) {
              try {
                const res = await net.fetch(url.href, {
                  bypassCustomProtocolHandlers: true,
                  signal: AbortSignal.timeout(timeoutMs),
                });
                if (res.status === 200) {
                  const buf = Buffer.from(await res.arrayBuffer());
                  const hash = sha256(buf);
                  await fs.writeFile(path.join(cacheDir, 'objects', hash), buf);
                  const type = res.headers.get('content-type') || 'application/octet-stream';
                  const cachedEntry = { hash, status: 200, type };
                  entries.set(key, cachedEntry);
                  byPath.set(`${request.method} ${url.origin}${url.pathname}`, cachedEntry);
                  bodyCache.set(hash, buf);
                  manifest.entries[key] = cachedEntry;
                  scheduleManifestWrite();
                  return cachedEntry;
                }
                if (res.status !== 429 && res.status < 500) return null;
              } catch {}
              if (attempt + 1 < maxAttempts) {
                await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
              }
            }
            return null;
          }).finally(() => {
            inflightFetches.delete(fetchKey);
          })
        );
      }
      entry = await inflightFetches.get(fetchKey);
    }
    if (!entry) {
      return new Response('', { status: 404 });
    }

    let body = await getBody(entry);
    if (url.pathname === '/js/tetrio.js') {
      const patched = patchTetrioClient(body.toString('utf8'), { appearance, graphicsPreset, videoOverrides });
      body = Buffer.from(patched, 'utf8');
    }

    return new Response(body, {
      status: entry.status,
      headers: {
        'content-type': entry.type,
        'access-control-allow-origin': '*',
      },
    });
  });

  return manifest;
}

module.exports = {
  hasPreparedClient,
  validatePreparedClient,
  prepareClient,
  installOfflineClientProtocol,
};

