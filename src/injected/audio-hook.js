// Wraps WebAudio AudioContext before TETR.IO loads so BGM graph operations
// are recorded against virtual timeline time and can be rendered deterministically
// via OfflineAudioContext, then mixed with captured SFX events.
(() => {
  const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
  if (!NativeAudioContext) return;

  window.__offlineSfx = [];
  window.__offlineBgmOps = [];
  window.__offlineBgmNodes = new Map();
  let nextNodeId = 1;

  function recordOp(op) {
    window.__offlineBgmOps.push(op);
  }

  class HookedAudioContext extends NativeAudioContext {
    constructor(options) {
      super(options);
      this.__hookedSampleRate = this.sampleRate;
      this.__destId = 0;
      if (!window.__offlinePrimaryAudioCtx) {
        window.__offlinePrimaryAudioCtx = this;
      }
    }

    get currentTime() {
      if (window.__timeline?.active) {
        return window.__timeline.seconds;
      }
      return super.currentTime;
    }

    createGain() {
      const node = super.createGain();
      const id = nextNodeId++;
      node.__offlineId = id;
      recordOp({ type: 'createGain', id, value: node.gain.value });

      const origSetValueAtTime = node.gain.setValueAtTime.bind(node.gain);
      node.gain.setValueAtTime = (v, t) => {
        recordOp({ type: 'param', id, method: 'setValueAtTime', args: [v, t] });
        return origSetValueAtTime(v, t);
      };

      const origLinear = node.gain.linearRampToValueAtTime.bind(node.gain);
      node.gain.linearRampToValueAtTime = (v, t) => {
        recordOp({ type: 'param', id, method: 'linearRampToValueAtTime', args: [v, t] });
        return origLinear(v, t);
      };

      const origExp = node.gain.exponentialRampToValueAtTime.bind(node.gain);
      node.gain.exponentialRampToValueAtTime = (v, t) => {
        recordOp({ type: 'param', id, method: 'exponentialRampToValueAtTime', args: [v, t] });
        return origExp(v, t);
      };

      const origTarget = node.gain.setTargetAtTime.bind(node.gain);
      node.gain.setTargetAtTime = (v, t, c) => {
        recordOp({ type: 'param', id, method: 'setTargetAtTime', args: [v, t, c] });
        return origTarget(v, t, c);
      };

      const origCancel = node.gain.cancelScheduledValues.bind(node.gain);
      node.gain.cancelScheduledValues = (t) => {
        recordOp({ type: 'param', id, method: 'cancelScheduledValues', args: [t] });
        return origCancel(t);
      };

      if (typeof node.gain.cancelAndHoldAtTime === 'function') {
        const origCancelHold = node.gain.cancelAndHoldAtTime.bind(node.gain);
        node.gain.cancelAndHoldAtTime = (t) => {
          recordOp({ type: 'param', id, method: 'cancelAndHoldAtTime', args: [t] });
          return origCancelHold(t);
        };
      }

      let gainVal = node.gain.value;
      Object.defineProperty(node.gain, 'value', {
        get: () => gainVal,
        set: (v) => {
          gainVal = v;
          recordOp({ type: 'setGainValue', id, value: v, time: window.__timeline?.active ? window.__timeline.seconds : 0 });
        },
      });

      const origConnect = node.connect.bind(node);
      node.connect = (dest, ...rest) => {
        const destId = dest === this.destination ? 0 : dest?.__offlineId;
        if (destId !== undefined) {
          recordOp({ type: 'connect', from: id, to: destId });
        }
        return origConnect(dest, ...rest);
      };

      return node;
    }

    createBiquadFilter() {
      const node = super.createBiquadFilter();
      const id = nextNodeId++;
      node.__offlineId = id;
      recordOp({ type: 'createBiquadFilter', id, filterType: node.type, frequency: node.frequency.value, q: node.Q.value });

      let filterType = node.type;
      Object.defineProperty(node, 'type', {
        get: () => filterType,
        set: (v) => {
          filterType = v;
          recordOp({ type: 'setProp', id, prop: 'type', value: v });
        },
      });

      for (const paramName of ['frequency', 'Q', 'gain']) {
        const param = node[paramName];
        const origSet = param.setValueAtTime.bind(param);
        param.setValueAtTime = (v, t) => {
          recordOp({ type: 'nodeParam', id, paramName, method: 'setValueAtTime', args: [v, t] });
          return origSet(v, t);
        };
        const origExp = param.exponentialRampToValueAtTime.bind(param);
        param.exponentialRampToValueAtTime = (v, t) => {
          recordOp({ type: 'nodeParam', id, paramName, method: 'exponentialRampToValueAtTime', args: [v, t] });
          return origExp(v, t);
        };
        const origLin = param.linearRampToValueAtTime.bind(param);
        param.linearRampToValueAtTime = (v, t) => {
          recordOp({ type: 'nodeParam', id, paramName, method: 'linearRampToValueAtTime', args: [v, t] });
          return origLin(v, t);
        };
        const origTarget = param.setTargetAtTime.bind(param);
        param.setTargetAtTime = (v, t, c) => {
          recordOp({ type: 'nodeParam', id, paramName, method: 'setTargetAtTime', args: [v, t, c] });
          return origTarget(v, t, c);
        };
      }

      const origConnect = node.connect.bind(node);
      node.connect = (dest, ...rest) => {
        const destId = dest === this.destination ? 0 : dest?.__offlineId;
        if (destId !== undefined) {
          recordOp({ type: 'connect', from: id, to: destId });
        }
        return origConnect(dest, ...rest);
      };

      return node;
    }

    createBufferSource() {
      const node = super.createBufferSource();
      const id = nextNodeId++;
      node.__offlineId = id;
      let storedBuffer = null;
      let storedLoop = false;
      let storedLoopStart = 0;
      let storedLoopEnd = 0;

      Object.defineProperty(node, 'buffer', {
        get: () => storedBuffer,
        set: (buf) => {
          storedBuffer = buf;
          node.__offlineBuffer = buf;
          recordOp({ type: 'setBuffer', id, buffer: buf });
        },
      });

      Object.defineProperty(node, 'loop', {
        get: () => storedLoop,
        set: (v) => {
          storedLoop = Boolean(v);
          recordOp({ type: 'setProp', id, prop: 'loop', value: storedLoop });
        },
      });

      Object.defineProperty(node, 'loopStart', {
        get: () => storedLoopStart,
        set: (v) => {
          storedLoopStart = Number(v) || 0;
          recordOp({ type: 'setProp', id, prop: 'loopStart', value: storedLoopStart });
        },
      });

      Object.defineProperty(node, 'loopEnd', {
        get: () => storedLoopEnd,
        set: (v) => {
          storedLoopEnd = Number(v) || 0;
          recordOp({ type: 'setProp', id, prop: 'loopEnd', value: storedLoopEnd });
        },
      });

      const origConnect = node.connect.bind(node);
      node.connect = (dest, ...rest) => {
        const destId = dest === this.destination ? 0 : dest?.__offlineId;
        if (destId !== undefined) {
          recordOp({ type: 'connect', from: id, to: destId });
        }
        return origConnect(dest, ...rest);
      };

      const origStart = node.start.bind(node);
      node.start = (when = 0, offset = 0, duration) => {
        recordOp({ type: 'start', id, when, offset, duration, preFreeze: !window.__timeline?.active });
        if (window.__timeline?.active) return;
        return duration !== undefined ? origStart(when, offset, duration) : origStart(when, offset);
      };

      const origStop = node.stop.bind(node);
      node.stop = (when) => {
        const nowSec = window.__timeline?.active ? window.__timeline.seconds : 0;
        const stopAt = when === undefined || (when === 0 && window.__timeline?.active) ? nowSec : when;
        recordOp({ type: 'stop', id, when: stopAt });
        if (window.__timeline?.active) return;
        return when === undefined ? origStop() : origStop(when);
      };

      return node;
    }

    async __renderOfflineMix(durationSeconds, { bgmVolume = 1, sfxVolume = 1 } = {}) {
      const sampleRate = this.sampleRate || 48000;
      const totalSamples = Math.max(1, Math.ceil(durationSeconds * sampleRate));
      const offline = new OfflineAudioContext(2, totalSamples, sampleRate);
      const nodes = new Map([[0, offline.destination]]);
      const stoppedNodes = new Set();

      for (const op of window.__offlineBgmOps) {
        if (op.type === 'createGain') {
          const g = offline.createGain();
          g.gain.value = op.value;
          nodes.set(op.id, g);
        } else if (op.type === 'createBiquadFilter') {
          const f = offline.createBiquadFilter();
          f.type = op.filterType || 'lowpass';
          if (op.frequency) f.frequency.value = op.frequency;
          if (op.q) f.Q.value = op.q;
          nodes.set(op.id, f);
        } else if (op.type === 'nodeParam') {
          const n = nodes.get(op.id);
          if (n && n[op.paramName] && typeof n[op.paramName][op.method] === 'function') {
            try {
              n[op.paramName][op.method](...op.args);
            } catch {}
          }
        } else if (op.type === 'setBuffer') {
          let src = nodes.get(op.id);
          if (!src) {
            src = offline.createBufferSource();
            nodes.set(op.id, src);
          }
          src.buffer = op.buffer;
        } else if (op.type === 'setProp') {
          const n = nodes.get(op.id);
          if (n) n[op.prop] = op.value;
        } else if (op.type === 'connect') {
          const from = nodes.get(op.from);
          const to = nodes.get(op.to);
          if (from && to) {
            try {
              from.connect(to);
            } catch {}
          }
        } else if (op.type === 'setGainValue') {
          const g = nodes.get(op.id);
          if (g) {
            try {
              g.gain.setValueAtTime(op.value, op.time || 0);
            } catch {}
          }
        } else if (op.type === 'param') {
          const g = nodes.get(op.id);
          if (g && typeof g.gain[op.method] === 'function') {
            try {
              g.gain[op.method](...op.args);
            } catch {}
          }
        } else if (op.type === 'start') {
          if (op.preFreeze) continue;
          const src = nodes.get(op.id);
          if (src && src.buffer) {
            try {
              if (op.duration !== undefined) src.start(op.when, op.offset, op.duration);
              else src.start(op.when, op.offset);
            } catch {}
          }
        } else if (op.type === 'stop') {
          if (stoppedNodes.has(op.id)) continue;
          const src = nodes.get(op.id);
          if (src) {
            try {
              src.stop(op.when);
              stoppedNodes.add(op.id);
            } catch {}
          }
        }
      }

      const rendered = await offline.startRendering();
      const left = rendered.getChannelData(0);
      const right = rendered.getChannelData(1);

      const bgmVol = Math.max(0, Number.isFinite(bgmVolume) ? bgmVolume : 1);
      if (bgmVol !== 1) {
        for (let i = 0; i < left.length; i++) {
          left[i] *= bgmVol;
          right[i] *= bgmVol;
        }
      }

      // Mix sample-accurate captured SFX
      const sfxVol = Math.max(0, Number.isFinite(sfxVolume) ? sfxVolume : 1);
      if (sfxVol > 0) {
        for (const sfx of window.__offlineSfx) {
          if (!sfx.buffer) continue;
          const sfxGain = sfx.gain * sfxVol;
          const srcBuf = sfx.buffer;
          const rate = (sfx.rate * srcBuf.sampleRate) / sampleRate;
          const eventStart = Math.max(0, Math.round(sfx.time * sampleRate));
          const end = Math.min(
            totalSamples,
            Math.ceil((sfx.time + sfx.length / sfx.rate) * sampleRate),
            Math.ceil(sfx.stop * sampleRate)
          );
          const src0 = srcBuf.getChannelData(0);
          const src1 = srcBuf.numberOfChannels > 1 ? srcBuf.getChannelData(1) : src0;
          const pan = Math.max(-1, Math.min(1, sfx.pan || 0));
          const a = Math.cos(((pan + 1) * Math.PI) / 4);
          const b = Math.sin(((pan + 1) * Math.PI) / 4);

          for (let frame = eventStart; frame < end; frame++) {
            const pos = sfx.offset * srcBuf.sampleRate + (frame - eventStart) * rate;
            const idx = Math.floor(pos);
            if (idx + 1 >= src0.length) break;
            const frac = pos - idx;
            const l = src0[idx] + (src0[idx + 1] - src0[idx]) * frac;
            const r = src1[idx] + (src1[idx + 1] - src1[idx]) * frac;
            if (srcBuf.numberOfChannels === 1) {
              left[frame] += l * sfxGain * a;
              right[frame] += l * sfxGain * b;
            } else if (pan <= 0) {
              left[frame] += sfxGain * (l + r * Math.cos(((pan + 1) * Math.PI) / 2));
              right[frame] += sfxGain * r * Math.sin(((pan + 1) * Math.PI) / 2);
            } else {
              left[frame] += sfxGain * l * Math.cos((pan * Math.PI) / 2);
              right[frame] += sfxGain * (r + l * Math.sin((pan * Math.PI) / 2));
            }
          }
        }
      }

      // Soft clip to prevent harsh digital clipping
      for (let i = 0; i < totalSamples; i++) {
        if (left[i] > 1) left[i] = 1;
        else if (left[i] < -1) left[i] = -1;
        if (right[i] > 1) right[i] = 1;
        else if (right[i] < -1) right[i] = -1;
      }

      return { sampleRate, left, right, totalSamples };
    }
  }

  window.AudioContext = HookedAudioContext;
  window.webkitAudioContext = HookedAudioContext;
})();

