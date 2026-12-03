"""Parser for TETR.IO .ttr (solo) and .ttrm (multiplayer) replay files."""

from __future__ import annotations

import gzip
import json
from pathlib import Path
from typing import Any

from tetrio_renderer.models import (
    HandlingConfig,
    PlayerReplay,
    ReplayData,
    ReplayEvent,
    RoundReplay,
    RulesetConfig,
)


def _load_json_payload(path: Path) -> dict[str, Any]:
    raw = path.read_bytes()
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)
    return json.loads(raw.decode("utf-8"))


def _parse_handling(raw: dict[str, Any] | None) -> HandlingConfig:
    if not raw:
        return HandlingConfig()
    return HandlingConfig(
        arr=float(raw.get("arr", 2.0)),
        das=float(raw.get("das", 10.0)),
        dcd=float(raw.get("dcd", 0.0)),
        sdf=float(raw.get("sdf", 20.0)),
        safelock=bool(raw.get("safelock", True)),
        cancel=bool(raw.get("cancel", False)),
    )


def _parse_ruleset(raw: dict[str, Any] | None) -> RulesetConfig:
    if not raw:
        return RulesetConfig()
    return RulesetConfig(
        gravity=float(raw.get("g", raw.get("gravity", 0.02))),
        gravity_increase=float(raw.get("gincrease", raw.get("gravity_increase", 0.0035))),
        gravity_margin=int(raw.get("gmargin", raw.get("gravity_margin", 7200))),
        lock_delay=int(raw.get("locktime", raw.get("lock_delay", 30))),
        lock_resets=int(raw.get("lockresets", 15)),
        garbage_cap=int(raw.get("garbagecap", 8)),
        garbage_multiplier=float(raw.get("garbagemultiplier", 1.0)),
        garbage_blocking=str(raw.get("garbageblocking", "combo")),
        bag_type=str(raw.get("bagtype", "7-bag")),
        kickset=str(raw.get("kickset", "SRS+")),
        allow_180=bool(raw.get("allow180", True)),
        allow_harddrop=bool(raw.get("allow_harddrop", True)),
        allow_hold=bool(raw.get("display_hold", raw.get("allow_hold", True))),
        b2b_chaining=bool(raw.get("b2bchaining", True)),
        b2b_charging=bool(raw.get("b2bcharging", False)),
        b2b_charge_base=int(raw.get("b2bcharge_base", 3)),
        clutch=bool(raw.get("clutch", True)),
        allclear_garbage=int(raw.get("allclear_garbage", 10)),
    )


def _normalize_events(raw_events: list[dict[str, Any]]) -> list[ReplayEvent]:
    events: list[ReplayEvent] = []
    for ev in raw_events:
        if not isinstance(ev, dict):
            continue
        frame = int(ev.get("frame", 0))
        ev_type = str(ev.get("type", ""))
        data = ev.get("data")
        if not isinstance(data, dict):
            data = {}
        subframe = float(data.get("subframe", ev.get("subframe", 0.0)) or 0.0)
        events.append(ReplayEvent(frame=frame, type=ev_type, data=data, subframe=subframe))
    events.sort(key=lambda e: (e.frame, e.subframe))
    return events


def _extract_seed_and_configs(
    events: list[ReplayEvent],
    fallback_options: dict[str, Any] | None = None,
    fallback_seed: int | None = None,
) -> tuple[int, HandlingConfig, RulesetConfig]:
    seed = fallback_seed if fallback_seed is not None else 123456
    options: dict[str, Any] = dict(fallback_options or {})
    handling_raw: dict[str, Any] = {}

    for ev in events:
        if ev.type == "full":
            opts = ev.data.get("options") or {}
            if isinstance(opts, dict):
                options.update(opts)
                if "seed" in opts:
                    seed = int(opts["seed"])
                if isinstance(opts.get("handling"), dict):
                    handling_raw.update(opts["handling"])
            if "seed" in ev.data:
                seed = int(ev.data["seed"])
            if isinstance(ev.data.get("handling"), dict):
                handling_raw.update(ev.data["handling"])
        elif ev.type == "start":
            if "seed" in ev.data:
                seed = int(ev.data["seed"])
            if isinstance(ev.data.get("handling"), dict):
                handling_raw.update(ev.data["handling"])
            if isinstance(ev.data.get("options"), dict):
                options.update(ev.data["options"])

    if "seed" in options and fallback_seed is None:
        seed = int(options["seed"])
    if isinstance(options.get("handling"), dict) and not handling_raw:
        handling_raw = options["handling"]

    return seed, _parse_handling(handling_raw), _parse_ruleset(options)


def _infer_total_frames(events: list[ReplayEvent], stats: dict[str, Any] | None = None) -> int:
    max_frame = max((e.frame for e in events), default=0)
    if stats and isinstance(stats.get("finaltime"), (int, float)):
        # finaltime is typically in ms; convert to 60fps frames if larger than max_frame
        ft_frames = int(round(float(stats["finaltime"]) / 1000.0 * 60.0))
        max_frame = max(max_frame, ft_frames)
    return max(max_frame + 60, 120)


def _parse_single_player_block(
    block: dict[str, Any],
    default_id: str,
    default_name: str,
) -> PlayerReplay:
    replay_obj = block.get("replay") if isinstance(block.get("replay"), dict) else block
    raw_events = replay_obj.get("events") or block.get("events") or []
    events = _normalize_events(raw_events)

    options = replay_obj.get("options") or block.get("options") or {}
    fallback_seed = replay_obj.get("seed", block.get("seed"))
    seed, handling, ruleset = _extract_seed_and_configs(
        events,
        fallback_options=options if isinstance(options, dict) else None,
        fallback_seed=int(fallback_seed) if fallback_seed is not None else None,
    )

    stats = block.get("stats") or block.get("lifetime") or {}
    if not isinstance(stats, dict):
        stats = {}

    user_obj = block.get("user") if isinstance(block.get("user"), dict) else {}
    username = str(
        block.get("username")
        or user_obj.get("username")
        or default_name
    )
    player_id = str(
        block.get("id")
        or block.get("_id")
        or user_obj.get("_id")
        or default_id
    )
    won = block.get("active")
    if "won" in block:
        won = bool(block["won"])

    return PlayerReplay(
        player_id=player_id,
        username=username,
        seed=seed,
        handling=handling,
        ruleset=ruleset,
        events=events,
        stats=stats,
        won=won if isinstance(won, bool) else None,
    )


def parse_replay(path: str | Path) -> ReplayData:
    """Parse a .ttr or .ttrm replay file into a ReplayData structure."""
    file_path = Path(path)
    payload = _load_json_payload(file_path)

    version = int(payload.get("version", 1))
    gamemode = str(payload.get("gamemode", "unknown"))
    replay_root = payload.get("replay") if isinstance(payload.get("replay"), dict) else payload

    # Case 1: Modern multiplayer .ttrm with replay.rounds
    raw_rounds = replay_root.get("rounds")
    if isinstance(raw_rounds, list) and raw_rounds:
        rounds: list[RoundReplay] = []
        users_meta = payload.get("users") or []
        for r_idx, raw_round in enumerate(raw_rounds):
            players: list[PlayerReplay] = []
            if isinstance(raw_round, list):
                for p_idx, p_block in enumerate(raw_round):
                    if not isinstance(p_block, dict):
                        continue
                    fallback_name = f"Player {p_idx + 1}"
                    fallback_id = f"p{p_idx + 1}"
                    if p_idx < len(users_meta) and isinstance(users_meta[p_idx], dict):
                        fallback_name = str(users_meta[p_idx].get("username", fallback_name))
                        fallback_id = str(users_meta[p_idx].get("_id", fallback_id))
                    players.append(_parse_single_player_block(p_block, fallback_id, fallback_name))
            total_frames = max(
                (_infer_total_frames(p.events, p.stats) for p in players),
                default=120,
            )
            rounds.append(RoundReplay(round_index=r_idx, players=players, total_frames=total_frames))

        return ReplayData(
            source_path=str(file_path),
            is_multiplayer=True,
            version=version,
            gamemode=gamemode if gamemode != "unknown" else "versus",
            rounds=rounds,
            metadata={
                "users": payload.get("users", []),
                "endcontext": payload.get("endcontext", []),
            },
        )

    # Case 2: Older v1 .ttrm with users + shared frames/events
    if isinstance(payload.get("users"), list) and len(payload["users"]) > 1:
        users = payload["users"]
        raw_frames = replay_root.get("frames") or replay_root.get("events") or []
        per_user_events: dict[int, list[dict[str, Any]]] = {i: [] for i in range(len(users))}
        for item in raw_frames:
            if not isinstance(item, dict):
                continue
            uidx = item.get("user")
            if isinstance(uidx, int) and uidx in per_user_events:
                per_user_events[uidx].append(item)
            else:
                for lst in per_user_events.values():
                    lst.append(item)

        players = []
        for idx, u in enumerate(users):
            uname = str(u.get("username", f"Player {idx + 1}")) if isinstance(u, dict) else f"Player {idx + 1}"
            uid = str(u.get("_id", f"p{idx + 1}")) if isinstance(u, dict) else f"p{idx + 1}"
            evs = _normalize_events(per_user_events[idx])
            seed, handling, ruleset = _extract_seed_and_configs(
                evs,
                fallback_options=replay_root.get("ruleset") or replay_root.get("options"),
                fallback_seed=replay_root.get("seed"),
            )
            players.append(
                PlayerReplay(
                    player_id=uid,
                    username=uname,
                    seed=seed,
                    handling=handling,
                    ruleset=ruleset,
                    events=evs,
                )
            )
        total_frames = max((_infer_total_frames(p.events, p.stats) for p in players), default=120)
        return ReplayData(
            source_path=str(file_path),
            is_multiplayer=True,
            version=version,
            gamemode=gamemode if gamemode != "unknown" else "versus",
            rounds=[RoundReplay(round_index=0, players=players, total_frames=total_frames)],
            metadata={"users": users, "endcontext": payload.get("endcontext", [])},
        )

    # Case 3: Solo .ttr replay
    solo_block = payload.get("data") if isinstance(payload.get("data"), dict) else payload
    user_info = payload.get("user") if isinstance(payload.get("user"), dict) else {}
    solo_name = str(user_info.get("username", "Player 1"))
    solo_id = str(user_info.get("_id", "p1"))
    player = _parse_single_player_block(solo_block, solo_id, solo_name)
    if isinstance(payload.get("endcontext"), dict):
        player.stats.update(payload["endcontext"])
    total_frames = _infer_total_frames(player.events, player.stats)
    return ReplayData(
        source_path=str(file_path),
        is_multiplayer=False,
        version=version,
        gamemode=gamemode if gamemode != "unknown" else "solo",
        rounds=[RoundReplay(round_index=0, players=[player], total_frames=total_frames)],
        metadata={"user": user_info, "endcontext": payload.get("endcontext", {})},
    )

