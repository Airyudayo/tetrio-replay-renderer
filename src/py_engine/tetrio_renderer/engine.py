"""TETR.IO-compatible deterministic single-player board & game engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any

from tetrio_renderer.models import (
    BOARD_TOTAL_HEIGHT,
    BOARD_WIDTH,
    FPS,
    PlayerReplay,
    ReplayEvent,
)
from tetrio_renderer.rng import PieceBagGenerator, TetrioRNG
from tetrio_renderer.srs import PIECE_SHAPES, SPAWN_POSITIONS, get_kicks


@dataclass
class ActivePiece:
    """Currently falling tetromino."""

    kind: str
    x: int
    y: int
    rot: int = 0
    last_kick: int = 0
    rotated_last: bool = False


@dataclass
class GarbageEntry:
    """Queued incoming garbage lines."""

    amount: int
    frame_received: int


@dataclass
class HardDropTrail:
    """Fading vertical light trail left by a hard drop."""

    min_x: int
    max_x: int
    start_y: int
    end_y: int
    kind: str
    timer: int
    max_timer: int = 10


@dataclass
class LockFlash:
    """Brief highlight pulse on newly locked mino cells."""

    cells: list[tuple[int, int]]
    timer: int
    max_timer: int = 8


@dataclass
class LineClearEffect:
    """Brief flash across cleared row positions."""

    rows: list[int]
    timer: int
    max_timer: int = 12


@dataclass
class PlayerSnapshot:
    """Immutable-like snapshot of a player's state for rendering a frame."""

    username: str
    board: list[list[str | None]]  # [y][x], y=0 is bottom
    active: ActivePiece | None
    ghost_y: int | None
    hold: str | None
    hold_locked: bool
    next_queue: list[str]
    garbage_queue_total: int
    dead: bool
    pieces_placed: int
    lines_cleared: int
    attack_sent: int
    combo: int
    b2b: int
    pps: float
    apm: float
    vs: float
    callout: str
    callout_timer: int
    frame: int
    hard_drop_trails: list[HardDropTrail] = field(default_factory=list)
    lock_flashes: list[LockFlash] = field(default_factory=list)
    line_clears: list[LineClearEffect] = field(default_factory=list)
    board_bounce: float = 0.0
    board_shake: float = 0.0
    b2b_surge: int = 0
    surge_blast: int = 0
    surge_blast_timer: int = 0
    danger: bool = False


class PlayerEngine:
    """Simulates a single player's board frame-by-frame from ReplayEvents."""

    def __init__(self, player_replay: PlayerReplay) -> None:
        self.replay = player_replay
        self.handling = player_replay.handling
        self.ruleset = player_replay.ruleset
        self.bag = PieceBagGenerator(player_replay.seed, self.ruleset.bag_type)
        self.garbage_rng = TetrioRNG(player_replay.seed ^ 0x5F3759DF)

        # Board: [y][x], y=0 is bottom, y=39 is top
        self.board: list[list[str | None]] = [
            [None for _ in range(BOARD_WIDTH)] for _ in range(BOARD_TOTAL_HEIGHT)
        ]

        self.active: ActivePiece | None = None
        self.hold: str | None = None
        self.hold_locked: bool = False
        self.dead: bool = False

        # Input state
        self.keys_down: set[str] = set()
        self.move_dir: int = 0  # -1 left, +1 right, 0 none
        self.das_timer: float = 0.0
        self.arr_timer: float = 0.0
        self.dcd_timer: float = 0.0

        # Gravity & lock delay
        self.gravity_acc: float = 0.0
        self.lock_timer: float = 0.0
        self.lock_resets: int = 0
        self.lowest_y: int = 99

        # Garbage & attack state
        self.garbage_queue: list[GarbageEntry] = []
        self.combo: int = -1
        self.b2b: int = -1
        self.b2b_surge: int = 0
        self.surge_blast: int = 0
        self.surge_blast_timer: int = 0
        self.pieces_placed: int = 0
        self.lines_cleared: int = 0
        self.attack_sent: int = 0
        self.garbage_received: int = 0

        # Visual callout & effects
        self.callout: str = ""
        self.callout_timer: int = 0
        self.hard_drop_trails: list[HardDropTrail] = []
        self.lock_flashes: list[LockFlash] = []
        self.line_clears: list[LineClearEffect] = []
        self.board_bounce: float = 0.0
        self.board_shake: float = 0.0
        self.sfx_events: list[tuple[int, str]] = []

        # Event cursor
        self._events = player_replay.events
        self._event_idx = 0
        self._has_interaction_confirm = any(
            e.type == "ige" and e.data.get("type") == "interaction_confirm"
            for e in self._events
        )
        self.frame = 0
        self._started = False

        # If there is no explicit 'start' event, spawn immediately on frame 0
        if not any(e.type == "start" for e in self._events):
            self._started = True
            self._spawn_next_piece()

    def _collides(self, kind: str, x: int, y: int, rot: int) -> bool:
        for dx, dy in PIECE_SHAPES[kind][rot]:
            nx, ny = x + dx, y + dy
            if nx < 0 or nx >= BOARD_WIDTH or ny < 0:
                return True
            if ny < BOARD_TOTAL_HEIGHT and self.board[ny][nx] is not None:
                return True
        return False

    def _ghost_y(self) -> int | None:
        if self.active is None:
            return None
        gy = self.active.y
        while not self._collides(self.active.kind, self.active.x, gy - 1, self.active.rot):
            gy -= 1
        return gy

    def _spawn_next_piece(self, kind: str | None = None) -> None:
        piece_kind = kind if kind is not None else self.bag.pop()
        sx, sy = SPAWN_POSITIONS[piece_kind]
        if self._collides(piece_kind, sx, sy, 0):
            # Try 1 row higher before topping out
            if not self._collides(piece_kind, sx, sy + 1, 0):
                sy += 1
            else:
                if not self.dead:
                    self.sfx_events.append((self.frame, "topout"))
                self.dead = True
                self.active = None
                return
        self.active = ActivePiece(kind=piece_kind, x=sx, y=sy, rot=0)
        self.gravity_acc = 0.0
        self.lock_timer = 0.0
        self.lock_resets = 0
        self.lowest_y = sy
        if self.move_dir != 0 and self.handling.dcd > 0.0:
            self.dcd_timer = self.handling.dcd

    def _try_move(self, dx: int, dy: int) -> bool:
        if self.active is None:
            return False
        nx, ny = self.active.x + dx, self.active.y + dy
        if not self._collides(self.active.kind, nx, ny, self.active.rot):
            self.active.x = nx
            self.active.y = ny
            self.active.rotated_last = False
            if dx != 0:
                self.sfx_events.append((self.frame, "move"))
            if ny < self.lowest_y:
                self.lowest_y = ny
                self.lock_timer = 0
            elif self._is_on_ground() and self.lock_resets < self.ruleset.lock_resets:
                self.lock_timer = 0
                self.lock_resets += 1
            return True
        return False

    def _try_rotate(self, delta: int) -> bool:
        if self.active is None:
            return False
        if delta == 2 and not self.ruleset.allow_180:
            return False
        from_rot = self.active.rot
        to_rot = (from_rot + delta) % 4
        kicks = get_kicks(self.active.kind, from_rot, to_rot)
        for kick_idx, (kx, ky) in enumerate(kicks):
            nx, ny = self.active.x + kx, self.active.y + ky
            if not self._collides(self.active.kind, nx, ny, to_rot):
                self.active.x = nx
                self.active.y = ny
                self.active.rot = to_rot
                self.active.last_kick = kick_idx
                self.active.rotated_last = True
                self.sfx_events.append((self.frame, "spin" if kick_idx > 0 else "rotate"))
                if ny < self.lowest_y:
                    self.lowest_y = ny
                    self.lock_timer = 0
                elif self.lock_resets < self.ruleset.lock_resets:
                    self.lock_timer = 0
                    self.lock_resets += 1
                return True
        return False

    def _is_on_ground(self) -> bool:
        if self.active is None:
            return False
        return self._collides(self.active.kind, self.active.x, self.active.y - 1, self.active.rot)

    def _detect_tspin(self, piece: ActivePiece) -> str:
        """Detect T-Spin ('full', 'mini', or 'none') using 3-corner rule."""
        if piece.kind != "T" or not piece.rotated_last:
            return "none"
        cx, cy = piece.x, piece.y
        corners = [
            (cx - 1, cy + 1),
            (cx + 1, cy + 1),
            (cx - 1, cy - 1),
            (cx + 1, cy - 1),
        ]
        filled = []
        for x, y in corners:
            if x < 0 or x >= BOARD_WIDTH or y < 0:
                filled.append(True)
            elif y >= BOARD_TOTAL_HEIGHT:
                filled.append(False)
            else:
                filled.append(self.board[y][x] is not None)
        if sum(filled) < 3:
            return "none"

        # Front corners depend on rotation state
        front_idx = {
            0: (0, 1),
            1: (1, 3),
            2: (2, 3),
            3: (0, 2),
        }[piece.rot]
        front_filled = filled[front_idx[0]] and filled[front_idx[1]]
        if front_filled or piece.last_kick == 4:
            return "full"
        return "mini"

    def _calculate_attack(self, lines: int, tspin: str, all_clear: bool) -> tuple[int, str]:
        if lines == 0:
            return 0, ""

        base = 0
        label = ""
        is_difficult = False

        if tspin == "full":
            is_difficult = True
            base = {1: 2, 2: 4, 3: 6}.get(lines, 0)
            label = {1: "T-SPIN SINGLE", 2: "T-SPIN DOUBLE", 3: "T-SPIN TRIPLE"}.get(lines, "T-SPIN")
        elif tspin == "mini":
            is_difficult = True
            base = 0 if lines == 1 else 2
            label = "T-SPIN MINI" if lines == 1 else "T-SPIN MINI DOUBLE"
        else:
            base = {1: 0, 2: 1, 3: 2, 4: 4}.get(lines, 0)
            label = {1: "SINGLE", 2: "DOUBLE", 3: "TRIPLE", 4: "TETRIS"}.get(lines, "")
            is_difficult = lines == 4

        surge_released = 0
        if is_difficult:
            self.b2b += 1
            if self.ruleset.b2b_charging and self.b2b >= 4:
                if self.b2b_surge == 0:
                    self.b2b_surge = self.ruleset.b2b_charge_base + (self.b2b - 4)
                    self.sfx_events.append((self.frame, "b2bcharge_start"))
                else:
                    self.b2b_surge += 1
                    tier = min(4, max(1, (self.b2b_surge - self.ruleset.b2b_charge_base) // 2 + 1))
                    self.sfx_events.append((self.frame, f"b2bcharge_{tier}"))
        else:
            if self.b2b_surge > 0:
                surge_released = self.b2b_surge
                self.surge_blast = surge_released
                self.surge_blast_timer = 45
                self.b2b_surge = 0
                blast_tier = min(4, max(1, surge_released // 3))
                self.sfx_events.append((self.frame, f"b2bcharge_blast_{blast_tier}"))
                self.sfx_events.append((self.frame, "btb_break"))
                self.board_shake = min(1.0, self.board_shake + 0.65)
            elif self.b2b >= 1:
                self.sfx_events.append((self.frame, "btb_break"))
            self.b2b = -1

        b2b_bonus = 1 if self.b2b >= 1 else 0
        if self.ruleset.b2b_chaining and self.b2b >= 3:
            b2b_bonus = min(4, 1 + (self.b2b - 1) // 2)
        combo_bonus = max(0, self.combo // 2) if self.combo >= 1 else 0
        if self.combo >= 2 and base > 0:
            combo_bonus = max(combo_bonus, min(self.combo - 1, 4))

        total = base + b2b_bonus + combo_bonus + surge_released
        if all_clear:
            total += self.ruleset.allclear_garbage
            label = "ALL CLEAR!"
            self.sfx_events.append((self.frame, "allclear"))

        total = int(round(total * self.ruleset.garbage_multiplier))
        if self.b2b >= 1 and label and not all_clear:
            label = f"B2B {label}"
        if surge_released > 0:
            label = f"{label} + SURGE {surge_released}!" if label else f"SURGE +{surge_released}!"

        # Line clear SFX
        if tspin != "none":
            self.sfx_events.append((self.frame, "clearspin"))
        elif lines == 4:
            self.sfx_events.append((self.frame, "clearquad"))
        else:
            self.sfx_events.append((self.frame, "clearline"))
        if self.b2b >= 1:
            self.sfx_events.append((self.frame, "clearbtb"))
        if self.combo >= 1:
            c_idx = min(16, self.combo)
            self.sfx_events.append((self.frame, f"combo_{c_idx}"))

        return total, label

    def _apply_garbage_lines(self, amount: int) -> None:
        if amount <= 0:
            return
        hole_x = int(self.garbage_rng.next_float() * BOARD_WIDTH)
        for _ in range(amount):
            # Shift board up by 1; if top has blocks, player dies
            if any(cell is not None for cell in self.board[BOARD_TOTAL_HEIGHT - 1]):
                if not self.dead:
                    self.sfx_events.append((self.frame, "topout"))
                self.dead = True
            self.board.pop()
            garbage_row: list[str | None] = [
                None if x == hole_x else "G" for x in range(BOARD_WIDTH)
            ]
            self.board.insert(0, garbage_row)
        self.sfx_events.append((self.frame, "garbagerise"))
        self.board_shake = min(1.0, self.board_shake + min(1.0, amount / 6.0))

    def _lock_piece(self) -> None:
        if self.active is None:
            return
        piece = self.active
        locked_cells: list[tuple[int, int]] = []
        for dx, dy in PIECE_SHAPES[piece.kind][piece.rot]:
            nx, ny = piece.x + dx, piece.y + dy
            if 0 <= nx < BOARD_WIDTH and 0 <= ny < BOARD_TOTAL_HEIGHT:
                self.board[ny][nx] = piece.kind
                locked_cells.append((nx, ny))
        if locked_cells:
            self.lock_flashes.append(LockFlash(cells=locked_cells, timer=8, max_timer=8))

        self.pieces_placed += 1
        tspin = self._detect_tspin(piece)

        # Clear full rows
        full_rows = [y for y in range(BOARD_TOTAL_HEIGHT) if all(self.board[y])]
        lines = len(full_rows)
        if lines > 0:
            self.line_clears.append(LineClearEffect(rows=full_rows[:], timer=12, max_timer=12))
            for y in reversed(full_rows):
                del self.board[y]
                self.board.append([None for _ in range(BOARD_WIDTH)])
            self.lines_cleared += lines
            self.combo += 1
        else:
            self.combo = -1

        all_clear = lines > 0 and all(
            cell is None for row in self.board[:22] for cell in row
        )
        attack, label = self._calculate_attack(lines, tspin, all_clear)

        # Cancel queued garbage before sending
        remaining_attack = attack
        while remaining_attack > 0 and self.garbage_queue:
            front = self.garbage_queue[0]
            if front.amount <= remaining_attack:
                remaining_attack -= front.amount
                self.garbage_queue.pop(0)
            else:
                front.amount -= remaining_attack
                remaining_attack = 0

        self.attack_sent += attack

        if label:
            self.callout = label
            self.callout_timer = 75

        # Receive garbage only when no lines were cleared
        if lines == 0 and self.garbage_queue:
            to_spawn = 0
            cap = self.ruleset.garbage_cap
            while self.garbage_queue and to_spawn < cap:
                front = self.garbage_queue[0]
                take = min(front.amount, cap - to_spawn)
                to_spawn += take
                front.amount -= take
                if front.amount <= 0:
                    self.garbage_queue.pop(0)
            self._apply_garbage_lines(to_spawn)

        self.active = None
        self.hold_locked = False
        if not self.dead:
            self._spawn_next_piece()

    def _hard_drop(self) -> None:
        if self.active is None or not self.ruleset.allow_harddrop:
            return
        start_y = self.active.y
        gy = self._ghost_y()
        if gy is not None:
            if start_y > gy:
                xs = [self.active.x + dx for dx, _ in PIECE_SHAPES[self.active.kind][self.active.rot]]
                self.hard_drop_trails.append(
                    HardDropTrail(
                        min_x=max(0, min(xs)),
                        max_x=min(BOARD_WIDTH - 1, max(xs)),
                        start_y=start_y,
                        end_y=gy,
                        kind=self.active.kind,
                        timer=10,
                        max_timer=10,
                    )
                )
                self.board_bounce = min(1.0, self.board_bounce + 0.55)
            self.active.y = gy
        self.sfx_events.append((self.frame, "harddrop"))
        self._lock_piece()

    def _do_hold(self) -> None:
        if self.active is None or self.hold_locked or not self.ruleset.allow_hold:
            return
        self.sfx_events.append((self.frame, "hold"))
        current_kind = self.active.kind
        if self.hold is None:
            self.hold = current_kind
            self._spawn_next_piece()
        else:
            swap_kind = self.hold
            self.hold = current_kind
            self._spawn_next_piece(swap_kind)
        self.hold_locked = True

    def _handle_keydown(self, key: str) -> None:
        if key in self.keys_down:
            return
        self.keys_down.add(key)

        if key == "moveLeft":
            self.move_dir = -1
            self.das_timer = 0.0
            self.arr_timer = 0.0
            self._try_move(-1, 0)
        elif key == "moveRight":
            self.move_dir = 1
            self.das_timer = 0.0
            self.arr_timer = 0.0
            self._try_move(1, 0)
        elif key == "rotateCW":
            self._try_rotate(1)
        elif key == "rotateCCW":
            self._try_rotate(-1)
        elif key == "rotate180":
            self._try_rotate(2)
        elif key == "hardDrop":
            self._hard_drop()
        elif key == "hold":
            self._do_hold()

    def _handle_keyup(self, key: str) -> None:
        self.keys_down.discard(key)
        if key == "moveLeft" and self.move_dir == -1:
            if "moveRight" in self.keys_down:
                self.move_dir = 1
                self.das_timer = 0.0
            else:
                self.move_dir = 0
        elif key == "moveRight" and self.move_dir == 1:
            if "moveLeft" in self.keys_down:
                self.move_dir = -1
                self.das_timer = 0.0
            else:
                self.move_dir = 0

    def _handle_ige(self, data: dict[str, Any]) -> None:
        inner = data.get("data") if isinstance(data.get("data"), dict) else data
        sub_type = data.get("type") or inner.get("type")
        valid_types = (
            ("interaction_confirm", "garbage")
            if self._has_interaction_confirm
            else ("interaction", "interaction_confirm", "garbage")
        )
        if sub_type in valid_types:
            amt = inner.get("amt", inner.get("garbage", 0))
            if isinstance(amt, (int, float)) and amt > 0:
                amt_int = int(amt)
                self.garbage_queue.append(GarbageEntry(amount=amt_int, frame_received=self.frame))
                self.garbage_received += amt_int
                if amt_int >= 6:
                    self.sfx_events.append((self.frame, "garbage_in_large"))
                elif amt_int >= 3:
                    self.sfx_events.append((self.frame, "garbage_in_medium"))
                else:
                    self.sfx_events.append((self.frame, "garbage_in_small"))

    def _process_event(self, ev: ReplayEvent) -> None:
        if ev.type == "start":
            if not self._started:
                self._started = True
                self._spawn_next_piece()
        elif ev.type == "keydown":
            key = str(ev.data.get("key", ""))
            if key:
                self._handle_keydown(key)
        elif ev.type == "keyup":
            key = str(ev.data.get("key", ""))
            if key:
                self._handle_keyup(key)
        elif ev.type == "ige":
            self._handle_ige(ev.data)
        elif ev.type == "end":
            # Optional: mark finished if end reason is topout
            reason = ev.data.get("reason")
            if reason in ("topout", "garbagesmash"):
                self.dead = True

    def _advance_physics(self, dt: float) -> None:
        """Advance DAS/ARR, gravity/soft-drop, and lock delay over sub-frame interval `dt`."""
        if dt <= 0.0 or not self._started or self.dead or self.active is None:
            return

        # Horizontal DAS/ARR with optional DCD
        if self.move_dir != 0:
            rem_dt = dt
            if self.dcd_timer > 0.0:
                if rem_dt <= self.dcd_timer:
                    self.dcd_timer -= rem_dt
                    rem_dt = 0.0
                else:
                    rem_dt -= self.dcd_timer
                    self.dcd_timer = 0.0

            if rem_dt > 0.0:
                if self.das_timer < self.handling.das:
                    need = self.handling.das - self.das_timer
                    if rem_dt < need:
                        self.das_timer += rem_dt
                        rem_dt = 0.0
                    else:
                        self.das_timer = self.handling.das
                        rem_dt -= need

                if self.das_timer >= self.handling.das and rem_dt > 0.0:
                    if self.handling.arr <= 0.0:
                        while self._try_move(self.move_dir, 0):
                            pass
                    else:
                        self.arr_timer += rem_dt
                        while self.arr_timer >= self.handling.arr:
                            self.arr_timer -= self.handling.arr
                            if not self._try_move(self.move_dir, 0):
                                break

        # Gravity + Soft Drop
        g = self.ruleset.gravity
        if self.frame > self.ruleset.gravity_margin:
            g += ((self.frame - self.ruleset.gravity_margin) / 60.0) * self.ruleset.gravity_increase

        if "softDrop" in self.keys_down:
            if self.handling.sdf >= 41:
                while self._try_move(0, -1):
                    pass
                g = 0.0
            else:
                g = max(g * self.handling.sdf, 0.25)

        self.gravity_acc += g * dt
        while self.gravity_acc >= 1.0 and self.active is not None:
            self.gravity_acc -= 1.0
            if not self._try_move(0, -1):
                self.gravity_acc = 0.0
                break

        # Lock delay
        if self.active is not None and self._is_on_ground():
            self.lock_timer += dt
            if self.lock_timer >= self.ruleset.lock_delay:
                self._lock_piece()

    def step(self) -> None:
        """Advance simulation by 1 frame (1/60s) with subframe event ordering."""
        cur_t = 0.0
        while self._event_idx < len(self._events) and self._events[self._event_idx].frame <= self.frame:
            ev = self._events[self._event_idx]
            ev_t = max(cur_t, min(1.0, ev.subframe)) if ev.frame == self.frame else 0.0
            if ev_t > cur_t:
                self._advance_physics(ev_t - cur_t)
                cur_t = ev_t
            self._process_event(ev)
            self._event_idx += 1

        if cur_t < 1.0:
            self._advance_physics(1.0 - cur_t)

        if self.callout_timer > 0:
            self.callout_timer -= 1
        if self.surge_blast_timer > 0:
            self.surge_blast_timer -= 1

        # Decay visual effects
        if self.hard_drop_trails:
            for t in self.hard_drop_trails:
                t.timer -= 1
            self.hard_drop_trails = [t for t in self.hard_drop_trails if t.timer > 0]
        if self.lock_flashes:
            for lf in self.lock_flashes:
                lf.timer -= 1
            self.lock_flashes = [lf for lf in self.lock_flashes if lf.timer > 0]
        if self.line_clears:
            for lc in self.line_clears:
                lc.timer -= 1
            self.line_clears = [lc for lc in self.line_clears if lc.timer > 0]
        self.board_bounce *= 0.65
        if self.board_bounce < 0.02:
            self.board_bounce = 0.0
        self.board_shake *= 0.72
        if self.board_shake < 0.02:
            self.board_shake = 0.0

        self.frame += 1

    def snapshot(self) -> PlayerSnapshot:
        """Capture current player state for rendering."""
        elapsed_sec = max(self.frame / float(FPS), 1e-6)
        pps = self.pieces_placed / elapsed_sec
        apm = (self.attack_sent / elapsed_sec) * 60.0
        vs = ((self.attack_sent + self.garbage_received * 0.5) / elapsed_sec) * 100.0
        return PlayerSnapshot(
            username=self.replay.username,
            board=[row[:] for row in self.board[:24]],
            active=ActivePiece(
                kind=self.active.kind,
                x=self.active.x,
                y=self.active.y,
                rot=self.active.rot,
            )
            if self.active
            else None,
            ghost_y=self._ghost_y(),
            hold=self.hold,
            hold_locked=self.hold_locked,
            next_queue=self.bag.peek(5),
            garbage_queue_total=sum(g.amount for g in self.garbage_queue),
            dead=self.dead,
            pieces_placed=self.pieces_placed,
            lines_cleared=self.lines_cleared,
            attack_sent=self.attack_sent,
            combo=self.combo,
            b2b=self.b2b,
            pps=pps,
            apm=apm,
            vs=vs,
            callout=self.callout,
            callout_timer=self.callout_timer,
            frame=self.frame,
            hard_drop_trails=list(self.hard_drop_trails),
            lock_flashes=list(self.lock_flashes),
            line_clears=list(self.line_clears),
            board_bounce=self.board_bounce,
            board_shake=self.board_shake,
            b2b_surge=self.b2b_surge,
            surge_blast=self.surge_blast,
            surge_blast_timer=self.surge_blast_timer,
            danger=any(
                cell is not None
                for row in self.board[16:22]
                for cell in row
            ),
        )

