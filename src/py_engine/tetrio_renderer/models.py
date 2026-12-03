"""Data models and constants for TETR.IO replays and engine."""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


BOARD_WIDTH = 10
BOARD_VISIBLE_HEIGHT = 20
BOARD_TOTAL_HEIGHT = 40  # 20 visible + 20 buffer rows above
FPS = 60

# Standard TETR.IO piece order for 7-bag
TETROMINOS = ("Z", "L", "O", "S", "I", "J", "T")

# Piece colors (RGB) matching TETR.IO's crisp modern palette
PIECE_COLORS: dict[str, tuple[int, int, int]] = {
    "I": (58, 198, 232),
    "O": (235, 200, 62),
    "T": (182, 82, 206),
    "S": (118, 212, 68),
    "Z": (228, 72, 78),
    "J": (78, 114, 224),
    "L": (235, 138, 56),
    "G": (122, 128, 138),  # Garbage
}

PIECE_HIGHLIGHT: dict[str, tuple[int, int, int]] = {
    k: (min(255, r + 45), min(255, g + 45), min(255, b + 45))
    for k, (r, g, b) in PIECE_COLORS.items()
}

PIECE_SHADOW: dict[str, tuple[int, int, int]] = {
    k: (max(0, r - 45), max(0, g - 45), max(0, b - 45))
    for k, (r, g, b) in PIECE_COLORS.items()
}


@dataclass
class HandlingConfig:
    """Player handling configuration (in frames at 60 FPS)."""

    arr: float = 2.0  # Auto Repeat Rate (frames per cell; 0 = instant)
    das: float = 10.0  # Delayed Auto Shift (frames)
    dcd: float = 0.0  # DAS Cut Delay
    sdf: float = 20.0  # Soft Drop Factor (41+ = infinite/instant)
    safelock: bool = True
    cancel: bool = False


@dataclass
class RulesetConfig:
    """Match/round ruleset parameters."""

    gravity: float = 0.02  # cells per frame
    gravity_increase: float = 0.0035
    gravity_margin: int = 7200  # frames before gravity increases
    lock_delay: int = 30  # frames
    lock_resets: int = 15
    garbage_cap: int = 8
    garbage_multiplier: float = 1.0
    garbage_blocking: str = "combo"  # combo, limited, none
    bag_type: str = "7-bag"
    kickset: str = "SRS+"
    allow_180: bool = True
    allow_harddrop: bool = True
    allow_hold: bool = True
    b2b_chaining: bool = True
    b2b_charging: bool = False
    b2b_charge_base: int = 3
    clutch: bool = True
    allclear_garbage: int = 10


@dataclass
class ReplayEvent:
    """Normalized replay event."""

    frame: int
    type: str  # start, full, keydown, keyup, ige, end, ...
    data: dict[str, Any] = field(default_factory=dict)
    subframe: float = 0.0


@dataclass
class PlayerReplay:
    """All replay data for a single player within a round."""

    player_id: str
    username: str
    seed: int
    handling: HandlingConfig = field(default_factory=HandlingConfig)
    ruleset: RulesetConfig = field(default_factory=RulesetConfig)
    events: list[ReplayEvent] = field(default_factory=list)
    stats: dict[str, Any] = field(default_factory=dict)
    won: bool | None = None


@dataclass
class RoundReplay:
    """A single round in a .ttrm or .ttr replay."""

    round_index: int
    players: list[PlayerReplay] = field(default_factory=list)
    total_frames: int = 0


@dataclass
class ReplayData:
    """Top-level parsed replay container."""

    source_path: str
    is_multiplayer: bool
    version: int
    gamemode: str
    rounds: list[RoundReplay] = field(default_factory=list)
    metadata: dict[str, Any] = field(default_factory=dict)

