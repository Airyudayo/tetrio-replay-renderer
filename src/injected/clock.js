// Deterministic virtual clock installed before TETR.IO loads.
// Real browser time is used during initial page load; once frozen,
// all timers, rAF, performance.now, and Date.now advance strictly on step(ms).
(() => {
  const native = {
    raf: window.requestAnimationFrame.bind(window),
    caf: window.cancelAnimationFrame.bind(window),
    setTimeout: window.setTimeout.bind(window),
    clearTimeout: window.clearTimeout.bind(window),
    now: performance.now.bind(performance),
    dateNow: Date.now.bind(Date),
  };

  let active = false;
  let time = 0;
  let origin = 0;
  let wallOrigin = 0;
  let seq = 0;
  const timers = new Map();
  const frames = new Map();

  const currentNow = () => (active ? time : native.now());
  performance.now = currentNow;
  Date.now = () => (active ? wallOrigin + (time - origin) : native.dateNow());

  function scheduleTimer(callback, delay, args, interval) {
    const id = ++seq;
    const ms = Math.max(interval ? 1 : 0, Number(delay) || 0);
    const entry = {
      callback,
      args,
      interval,
      delay: ms,
      due: currentNow() + ms,
      nativeId: null,
    };
    timers.set(id, entry);

    const fire = () => {
      if (!timers.has(id) || active) return;
      if (!interval) timers.delete(id);
      if (typeof callback === 'function') callback(...args);
      else (0, eval)(String(callback));
      if (interval && timers.has(id)) {
        entry.due = currentNow() + entry.delay;
        entry.nativeId = native.setTimeout(fire, entry.delay);
      }
    };

    if (!active) {
      entry.nativeId = native.setTimeout(fire, entry.delay);
    }
    return id;
  }

  window.setTimeout = (cb, ms, ...args) => scheduleTimer(cb, ms, args, false);
  window.setInterval = (cb, ms, ...args) => scheduleTimer(cb, ms, args, true);
  window.clearTimeout = window.clearInterval = (id) => {
    const t = timers.get(id);
    if (t && t.nativeId !== null) native.clearTimeout(t.nativeId);
    timers.delete(id);
  };

  window.requestAnimationFrame = (callback) => {
    const id = ++seq;
    const entry = { callback, nativeId: null };
    frames.set(id, entry);
    if (!active) {
      entry.nativeId = native.raf((t) => {
        if (active || !frames.has(id)) return;
        frames.delete(id);
        callback(t);
      });
    }
    return id;
  };

  window.cancelAnimationFrame = (id) => {
    const f = frames.get(id);
    if (f && f.nativeId !== null) native.caf(f.nativeId);
    frames.delete(id);
  };

  window.__timeline = {
    get active() {
      return active;
    },
    get seconds() {
      return active ? (time - origin) / 1000 : 0;
    },
    get time() {
      return time;
    },
    wallNow: native.now,
    freeze() {
      if (active) return;
      time = origin = 65536;
      wallOrigin = 1700000000000;
      active = true;
      for (const t of timers.values()) {
        if (t.nativeId !== null) native.clearTimeout(t.nativeId);
        t.due = time + Math.max(0, t.delay);
      }
      for (const f of frames.values()) {
        if (f.nativeId !== null) native.caf(f.nativeId);
      }
    },
    restartOrigin() {
      if (!active) return;
      origin = time;
      wallOrigin = 1700000000000;
    },
    step(ms) {
      if (!active) throw new Error('Clock is not frozen');
      const target = time + ms;
      let guard = 0;
      while (true) {
        let nextId = null;
        let nextTimer = null;
        for (const [id, t] of timers) {
          if (t.due <= target && (!nextTimer || t.due < nextTimer.due)) {
            nextId = id;
            nextTimer = t;
          }
        }
        if (!nextTimer) break;
        if (++guard > 20000) throw new Error('Runaway virtual timer');
        time = Math.max(time, nextTimer.due);
        if (nextTimer.interval) nextTimer.due = time + nextTimer.delay;
        else timers.delete(nextId);
        if (typeof nextTimer.callback === 'function') {
          nextTimer.callback(...nextTimer.args);
        } else {
          (0, eval)(String(nextTimer.callback));
        }
      }
      time = target;
      const batch = [...frames];
      frames.clear();
      for (const [, frame] of batch) {
        frame.callback(time);
      }
    },
    yield() {
      return new Promise((resolve) => native.setTimeout(resolve, 0));
    },
  };
})();

