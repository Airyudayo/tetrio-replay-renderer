// Replay Preview Canvas 2D Renderer powered by /home/airyu/tetrio_renderer Python engine.
(() => {
  const COLORS = {
    i: '#41afde',
    o: '#f7d33e',
    t: '#b451ac',
    s: '#66c65c',
    z: '#ef624d',
    j: '#1983bf',
    l: '#ef9535',
    g: '#7f8794',
  };

  const MINI_SHAPES = {
    i: [
      [0, 0, 0, 0],
      [1, 1, 1, 1],
    ],
    o: [
      [1, 1],
      [1, 1],
    ],
    t: [
      [0, 1, 0],
      [1, 1, 1],
    ],
    s: [
      [0, 1, 1],
      [1, 1, 0],
    ],
    z: [
      [1, 1, 0],
      [0, 1, 1],
    ],
    j: [
      [1, 0, 0],
      [1, 1, 1],
    ],
    l: [
      [0, 0, 1],
      [1, 1, 1],
    ],
  };

  function drawMiniPiece(ctx, type, cx, cy, size) {
    if (!type || !MINI_SHAPES[type]) return;
    const mat = MINI_SHAPES[type];
    const rows = mat.length;
    const cols = mat[0].length;
    const startX = cx - (cols * size) / 2;
    const startY = cy - (rows * size) / 2;
    ctx.fillStyle = COLORS[type] || '#ccc';
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if (!mat[r][c]) continue;
        ctx.fillRect(startX + c * size + 1, startY + r * size + 1, size - 2, size - 2);
      }
    }
  }

  function drawBoard(ctx, p, ox, oy, cell) {
    const bw = 10 * cell;
    const bh = 20 * cell;

    // Board background & border
    ctx.fillStyle = '#090b10';
    ctx.fillRect(ox, oy, bw, bh);
    ctx.strokeStyle = p.d ? '#ef4444' : '#2b3347';
    ctx.lineWidth = 2;
    ctx.strokeRect(ox, oy, bw, bh);

    // Subtle grid
    ctx.strokeStyle = 'rgba(255,255,255,0.04)';
    ctx.lineWidth = 1;
    for (let c = 1; c < 10; c++) {
      ctx.beginPath();
      ctx.moveTo(ox + c * cell, oy);
      ctx.lineTo(ox + c * cell, oy + bh);
      ctx.stroke();
    }
    for (let r = 1; r < 20; r++) {
      ctx.beginPath();
      ctx.moveTo(ox, oy + r * cell);
      ctx.lineTo(ox + bw, oy + r * cell);
      ctx.stroke();
    }

    // Board cells: p.b has 22 rows (index 0 = y=21, index 2 = y=19 top visible, index 21 = y=0 bottom)
    for (let idx = 0; idx < p.b.length; idx++) {
      const rowStr = p.b[idx];
      const visRow = idx - 2; // 0..19 for visible rows, -2..-1 for above-top buffer
      for (let c = 0; c < 10; c++) {
        const ch = rowStr[c];
        if (!ch || ch === '.') continue;
        ctx.fillStyle = COLORS[ch] || '#7f8794';
        ctx.fillRect(ox + c * cell + 1, oy + visRow * cell + 1, cell - 2, cell - 2);
      }
    }

    // Ghost piece (y=0 is bottom, y=19 is top visible -> visRow = 19 - y)
    if (p.gc && p.gc.length > 0 && !p.d) {
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      for (const [gx, gy] of p.gc) {
        const visRow = 19 - gy;
        if (visRow >= -2 && visRow < 20) {
          ctx.fillRect(ox + gx * cell + 1, oy + visRow * cell + 1, cell - 2, cell - 2);
        }
      }
    }

    // Active piece
    if (p.ac && p.ac.length > 0 && p.a && !p.d) {
      ctx.fillStyle = COLORS[p.a] || '#fff';
      for (const [ax, ay] of p.ac) {
        const visRow = 19 - ay;
        if (visRow >= -2 && visRow < 20) {
          ctx.fillRect(ox + ax * cell + 1, oy + visRow * cell + 1, cell - 2, cell - 2);
        }
      }
    }

    // Garbage bar (left edge of board)
    if (p.g > 0) {
      const gH = Math.min(20, p.g) * cell;
      ctx.fillStyle = '#ef4444';
      ctx.fillRect(ox - 5, oy + bh - gH, 4, gH);
    }

    // Hold box (left)
    const boxW = cell * 3.4;
    ctx.fillStyle = '#0f131d';
    ctx.fillRect(ox - boxW - 10, oy, boxW, cell * 3);
    ctx.strokeStyle = '#252b3b';
    ctx.strokeRect(ox - boxW - 10, oy, boxW, cell * 3);
    ctx.fillStyle = '#8b95ad';
    ctx.font = 'bold 10px sans-serif';
    ctx.fillText('HOLD', ox - boxW - 4, oy + 12);
    drawMiniPiece(ctx, p.h, ox - boxW / 2 - 10, oy + cell * 1.8, Math.max(6, cell * 0.55));

    // Next queue (right)
    ctx.fillStyle = '#0f131d';
    ctx.fillRect(ox + bw + 8, oy, boxW, cell * 11);
    ctx.strokeStyle = '#252b3b';
    ctx.strokeRect(ox + bw + 8, oy, boxW, cell * 11);
    ctx.fillStyle = '#8b95ad';
    ctx.fillText('NEXT', ox + bw + 14, oy + 12);
    for (let i = 0; i < (p.n?.length || 0); i++) {
      drawMiniPiece(ctx, p.n[i], ox + bw + 8 + boxW / 2, oy + cell * (1.9 + i * 2.0), Math.max(6, cell * 0.52));
    }

    // Callout text
    if (p.c) {
      ctx.fillStyle = '#ffcb6b';
      ctx.font = 'bold 12px sans-serif';
      ctx.fillText(p.c, ox - boxW - 10, oy + cell * 4.5);
    }

    // Player name & stats below board
    ctx.fillStyle = p.d ? '#ef4444' : '#e9edf5';
    ctx.font = 'bold 13px sans-serif';
    ctx.fillText(p.u || 'Player', ox, oy + bh + 18);
    ctx.fillStyle = '#8b95ad';
    ctx.font = '11px sans-serif';
    ctx.fillText(`${p.p}P · ${p.pps.toFixed(2)} PPS · ${p.l}L · ${p.apm.toFixed(1)} APM`, ox, oy + bh + 34);
  }

  class ReplayPreviewPlayer {
    constructor(canvas, onFrameUpdate = () => {}) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d');
      this.onFrameUpdate = onFrameUpdate;
      this.frames = [];
      this.maxFrame = 0;
      this.currentFrame = 0;
      this.playing = false;
      this.speed = 1;
      this.rafId = null;
      this.lastTick = 0;
      this.accMs = 0;
    }

    loadRoundData(roundData) {
      this.pause();
      this.frames = roundData?.frames || [];
      this.maxFrame = Math.max(1, this.frames.length - 1);
      this.currentFrame = 0;
      this.draw();
      this.onFrameUpdate(0, this.maxFrame);
    }

    seek(targetFrame) {
      this.currentFrame = Math.max(0, Math.min(this.maxFrame, Math.round(targetFrame)));
      this.draw();
      this.onFrameUpdate(this.currentFrame, this.maxFrame);
    }

    play() {
      if (this.playing || this.frames.length === 0) return;
      if (this.currentFrame >= this.maxFrame) {
        this.currentFrame = 0;
      }
      this.playing = true;
      this.lastTick = performance.now();
      this.accMs = 0;
      const loop = (now) => {
        if (!this.playing) return;
        const dt = Math.min(100, now - this.lastTick);
        this.lastTick = now;
        this.accMs += dt * this.speed;
        const stepMs = 1000 / 60;
        let stepped = false;
        while (this.accMs >= stepMs) {
          this.accMs -= stepMs;
          if (this.currentFrame < this.maxFrame) {
            this.currentFrame++;
            stepped = true;
          } else {
            this.playing = false;
            break;
          }
        }
        if (stepped) {
          this.draw();
          this.onFrameUpdate(this.currentFrame, this.maxFrame);
        }
        if (this.playing) this.rafId = requestAnimationFrame(loop);
      };
      this.rafId = requestAnimationFrame(loop);
    }

    pause() {
      this.playing = false;
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    draw() {
      const { ctx, canvas } = this;
      ctx.fillStyle = '#0b0d13';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      const players = this.frames[this.currentFrame];
      if (!players || players.length === 0) return;

      const cell = Math.floor(Math.min((canvas.height - 65) / 20, canvas.width / (players.length * 19)));
      const oy = 18;

      if (players.length === 1) {
        drawBoard(ctx, players[0], Math.floor((canvas.width - cell * 10) / 2), oy, cell);
      } else {
        const gap = cell * 9;
        const totalW = cell * 10 * 2 + gap;
        const startX = Math.floor((canvas.width - totalW) / 2) + cell * 0.2;
        drawBoard(ctx, players[0], startX, oy, cell);
        drawBoard(ctx, players[1], startX + cell * 10 + gap, oy, cell);
      }
    }
  }

  window.ReplayPreviewPlayer = ReplayPreviewPlayer;
})();
