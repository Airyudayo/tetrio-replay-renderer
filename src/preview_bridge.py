#!/usr/bin/env python3
"""Simulates a replay round using /home/airyu/tetrio_renderer's Python engine
and outputs compact frame snapshots as JSON for the UI Replay Preview.
"""

import json
import sys
from pathlib import Path

ENGINE_ROOT = Path(__file__).resolve().parent / "py_engine"
if str(ENGINE_ROOT) not in sys.path:
    sys.path.insert(0, str(ENGINE_ROOT))

from tetrio_renderer.parser import parse_replay
from tetrio_renderer.engine import PlayerEngine
from tetrio_renderer.srs import PIECE_SHAPES


def compact_board(board):
    # Return rows 21 down to 0 (22 rows: 2 buffer rows + 20 visible rows)
    rows = []
    for y in range(21, -1, -1):
        row = board[y]
        rows.append("".join((c[0].lower() if c else ".") for c in row))
    return rows


def piece_cells(active, override_y=None):
    if active is None:
        return []
    kind = active.kind.upper()
    rot = active.rot % 4
    offsets = PIECE_SHAPES.get(kind, {}).get(rot, ())
    base_y = active.y if override_y is None else override_y
    return [[active.x + dx, base_y + dy] for dx, dy in offsets]


def main():
    if len(sys.argv) < 3:
        print(json.dumps({"error": "Usage: preview_bridge.py <replay_path> <round_index>"}))
        sys.exit(1)

    replay_path = sys.argv[1]
    round_idx = int(sys.argv[2])

    replay = parse_replay(replay_path)
    if round_idx < 0 or round_idx >= len(replay.rounds):
        round_idx = 0

    rnd = replay.rounds[round_idx]
    players_data = rnd.players[:2]
    engines = [PlayerEngine(p) for p in players_data]
    total_frames = max(1, rnd.total_frames)

    frames = []
    for _ in range(total_frames + 1):
        frame_players = []
        for eng in engines:
            eng.step()
            snap = eng.snapshot()
            frame_players.append({
                "u": snap.username,
                "b": compact_board(snap.board),
                "a": snap.active.kind.lower() if snap.active else None,
                "ac": piece_cells(snap.active),
                "gc": piece_cells(snap.active, snap.ghost_y) if (snap.active and snap.ghost_y is not None) else [],
                "h": snap.hold.lower() if snap.hold else None,
                "n": [x.lower() for x in snap.next_queue[:5]],
                "g": snap.garbage_queue_total,
                "p": snap.pieces_placed,
                "l": snap.lines_cleared,
                "pps": round(snap.pps, 2),
                "apm": round(snap.apm, 1),
                "c": snap.callout if snap.callout_timer > 0 else "",
                "d": snap.dead,
            })
        frames.append(frame_players)

    print(json.dumps({
        "roundIndex": round_idx,
        "totalFrames": total_frames,
        "frames": frames,
    }, separators=(",", ":")))


if __name__ == "__main__":
    main()

