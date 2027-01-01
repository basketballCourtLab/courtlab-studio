#!/usr/bin/env python3
"""Build the public demo library in data/demos from original fictional scenes.

Every team, player and trajectory below is invented: no real game, player or
third-party tracking data is used. Writes catalog.json, public_allowlist.json,
{demo_id}/result.json and {demo_id}/notes.json. Output is deterministic.

    python3 scripts/build_curated_demos.py

Standard library only. The What-if rules, metrics and note templating are imported
from build_nba_demos.py (code only, no data), so there is one Python copy to keep in
step with frontend/src/lib/whatifRollout.ts.
"""

from __future__ import annotations

import argparse
import math
from pathlib import Path
from types import SimpleNamespace
from typing import Any

from build_nba_demos import (
    CREATED_AT,
    REPO,
    STEP_MS,
    WHATIF_STEPS,
    Vec,
    WhatIf,
    build_notes,
    clamp_court,
    compute_metrics,
    lerp,
    toward,
    write_json,
)

DATA_SOURCE = "fictional_curated_demo"
MODEL_VERSION = "playif-whatif-demo-v1"  # ROLLOUT_MODEL in whatifRollout.ts
ATTRIBUTION = "CourtLab Original Fictional Curated Scene (Rights-Cleared)"
CAVEAT = (
    "팀, 선수, 움직임을 모두 직접 창작한 가상 장면입니다. 실제 경기 영상이나 실측 트래킹 데이터가 아닙니다. "
    "What-if 경로는 미리 계산한 규칙 기반 롤아웃이며, 학습된 모델의 예측이 아닙니다."
)
EXCLUDED_SOURCES = ["skillcorner_acb_raw", "nba_sportvu_raw", "teamtrack_raw", "trackid3x3_raw"]

PASS_MPS, SHOT_MPS = 11.0, 9.0  # as in assumedBallAt, frontend/src/lib/whatif.ts
SMOOTH_S = 0.5  # half-width of the kernel that rounds off waypoint corners

# Scenes are authored attacking the rim at +x; `mirror` turns one around to -x.
# attack:  (number, name, [(t, x, y), ...]) waypoints in seconds and metres.
# defense: (number, name, [(t, gap, help), ...]) guarding the attacker in the same slot.
#          gap: metres from the man toward the rim (negative: trailing him).
#          help: 0 stays with the man, 1 stands at the help spot in front of the rim.
#          A slot listed in "free" uses (t, x, y) waypoints instead, like an attacker.
# ball:    (from, to, slot) possessions; the ball flies in the time between two of them.
# In note text, {aw}/{dw}/{nd} are the frame metrics and {gap:Name} is that attacker's
# nearest-defender distance, so the numbers always come from the exported frame.
HELP_SPOT: Vec = (10.4, -0.6)
RIM: Vec = (12.425, 0.0)

DEMOS: list[dict[str, Any]] = [
    {
        "id": "curated-pick-and-roll",
        "title": "가상 시나리오 · 하이 픽앤롤",
        "matchup": "SOL @ ARC",
        "quarter": "가상 Q4 · 02:18",
        "summary": "톱에서 스크린을 받은 솔베인. 직접 돌파하는 대신 약측 코너로 킥아웃하거나 풀업 점퍼를 던졌다면?",
        "tag": "픽앤롤 · 림 어택",
        "scenes": ["하이 픽앤롤 세팅", "스크린 이후 선택 · 돌파"],
        "split_ms": 5000, "anchor_ms": 7200, "end_ms": 10000,
        "target": 2, "mirror": False, "free": {0},  # observed action: drive
        "attack": [
            (7, "Solvane", [(0, 2.6, 1.6), (2.5, 4.3, 1.0), (5.0, 4.6, 0.5), (5.9, 4.9, -1.3), (7.2, 6.9, -2.7), (8.6, 11.5, -0.9), (10, 11.9, -1.6)]),
            (12, "Tarrick", [(0, 9.0, -5.2), (2.5, 11.6, -6.5), (10, 12.0, -6.7)]),
            (3, "Ondrel", [(0, 10.6, 4.4), (3.0, 12.2, 6.6), (10, 12.4, 6.7)]),
            (21, "Quillam", [(0, 5.6, 5.4), (3.0, 6.4, 5.6), (7.0, 6.6, 5.9), (10, 7.0, 5.7)]),
            (44, "Grathor", [(0, 10.8, 2.2), (2.2, 9.6, 1.8), (4.4, 5.9, -0.6), (5.9, 6.0, -0.5), (7.2, 7.9, 0.6), (8.8, 10.9, 1.7), (10, 11.2, 1.9)]),
        ],
        "defense": [
            # Fights over the screen and trails.
            (5, "Arquent", [(0, 4.1, 1.35), (2.5, 5.5, 0.9), (4.9, 5.7, 0.4), (5.9, 5.05, -0.2), (6.5, 5.0, -1.4), (7.2, 6.1, -2.1), (8.6, 10.6, -1.7), (10, 11.2, -2.4)]),
            (14, "Velmor", [(0, 1.5, 0), (5.0, 1.7, 0), (7.2, 1.8, 0.1), (10, 1.9, 0.1)]),
            (9, "Kestrin", [(0, 1.5, 0), (5.0, 2.4, 0.2), (7.2, 1.5, 0.55), (8.6, 1.5, 0.5), (10, 1.5, 0.3)]),
            (31, "Pellow", [(0, 1.6, 0), (5.0, 1.9, 0.1), (7.2, 2.0, 0.2), (10, 2.0, 0.2)]),
            (50, "Thornax", [(0, 1.0, 0), (4.4, 1.9, 0), (5.9, 2.6, 0.2), (7.2, 2.2, 0.6), (8.6, 1.0, 0.3), (10, 1.0, 0)]),
        ],
        "ball": [(0.0, 8.7, 0)],
        "notes": [
            (4400, "그라소르가 톱까지 올라와 스크린을 준비합니다. 양쪽 코너를 채운 공격 폭은 {aw}, 수비 폭은 {dw}입니다."),
            (7200, "솔베인이 스크린을 타고 나온 결정 순간입니다. 도움 수비가 페인트로 들어오면서 약측 코너 온드렐의 간격이 {gap:Ondrel}까지 벌어졌습니다."),
            (8200, "솔베인은 킥아웃 대신 직접 돌파를 선택했습니다. 1초 뒤 평균 최근접 수비 간격은 {nd}입니다."),
        ],
    },
    {
        "id": "curated-weakside-kickout",
        "title": "가상 시나리오 · 약측 킥아웃",
        "matchup": "NVA @ BAY",
        "quarter": "가상 Q2 · 06:41",
        "summary": "페인트를 건드린 노바린에게 수비가 몰린 순간. 반대편 윙 패스 대신 베이스라인 돌파나 점퍼를 택했다면?",
        "tag": "페인트 터치 · 약측 스페이싱",
        "scenes": ["윙 진입 · 간격 만들기", "페인트 터치 · 약측 패스"],
        "split_ms": 4400, "anchor_ms": 6400, "end_ms": 9600,
        "target": 2, "mirror": False,  # observed action: pass
        "attack": [
            (1, "Novarin", [(0, 4.0, -3.6), (3.0, 5.8, -4.8), (4.8, 6.4, -4.6), (6.4, 9.8, -2.2), (7.2, 10.2, -1.9), (9.6, 8.4, -3.9)]),
            (8, "Caldrix", [(0, 4.8, 1.2), (4.0, 4.6, -0.2), (9.6, 4.5, -0.6)]),
            (15, "Yorvik", [(0, 9.8, 4.6), (3.6, 7.6, 5.7), (6.4, 7.4, 5.9), (9.6, 7.5, 5.8)]),
            (27, "Zellan", [(0, 11.4, -5.6), (3.0, 12.4, -6.6), (9.6, 12.5, -6.7)]),
            (42, "Ostrum", [(0, 8.6, -0.8), (3.0, 10.6, 2.2), (6.4, 11.3, 2.5), (9.6, 11.6, 1.9)]),
        ],
        "defense": [
            (4, "Baywick", [(0, 1.4, 0), (4.6, 1.1, 0), (6.4, 0.95, 0), (9.6, 1.2, 0)]),
            (10, "Merrow", [(0, 1.6, 0), (4.6, 1.9, 0.1), (6.4, 2.1, 0.25), (9.6, 1.8, 0.1)]),
            (17, "Fenlor", [(0, 1.5, 0), (4.4, 2.2, 0.2), (6.4, 2.4, 0.62), (6.9, 2.0, 0.5), (8.0, 1.0, 0), (9.6, 0.9, 0)]),
            (33, "Harkesh", [(0, 1.5, 0), (4.6, 1.7, 0), (6.4, 1.9, 0.15), (9.6, 1.7, 0.1)]),
            (52, "Dunmar", [(0, 1.1, 0), (4.6, 1.0, 0.1), (6.4, 1.0, 0.5), (8.0, 1.0, 0.2), (9.6, 0.9, 0)]),
        ],
        "ball": [(0.0, 6.4, 0), (7.2, 8.2, 2)],
        "notes": [
            (3600, "노바린이 윙에서 일대일을 준비합니다. 동료들이 넓게 벌려 공격 폭은 {aw}입니다."),
            (6400, "노바린이 페인트에 닿자 수비가 안쪽으로 모입니다. 반대편 윙 요르빅은 수비와 {gap:Yorvik} 떨어져 있습니다."),
            (7400, "패스를 받은 요르빅에게 클로즈아웃이 들어옵니다. 1초 사이 간격이 {gap:Yorvik}로 줄었으니 첫 도움 수비의 출발 위치를 확인해 보세요."),
        ],
    },
    {
        "id": "curated-transition-split",
        "title": "가상 시나리오 · 세컨더리 브레이크",
        "matchup": "VEX @ KNG",
        "quarter": "가상 Q3 · 09:07",
        "summary": "수비가 자리를 잡기 전 톱에 도착한 벡슬리. 풀업 3점 대신 윙 패스나 레인 돌파를 선택했다면?",
        "tag": "얼리 오펜스 · 풀업 3점",
        "scenes": ["속공 전개 · 레인 채우기", "얼리 오펜스 · 풀업 3점"],
        "split_ms": 3000, "anchor_ms": 5000, "end_ms": 7600,
        "target": 1, "mirror": True,  # observed action: shot
        "attack": [
            (2, "Vexley", [(0, -9.0, -0.8), (1.2, -8.2, -0.9), (4.3, 4.1, -0.9), (5.0, 4.9, -0.8), (7.6, 5.2, -0.7)]),
            (6, "Riventh", [(0, -7.4, 4.2), (1.2, -6.2, 4.8), (4.2, 7.2, 5.9), (5.0, 7.8, 6.0), (7.6, 8.0, 6.0)]),
            (13, "Corvane", [(0, -6.4, -4.6), (1.2, -5.2, -5.2), (4.2, 10.6, -6.5), (5.0, 11.9, -6.7), (7.6, 12.2, -6.7)]),
            (20, "Ashmere", [(0, -11.2, 1.8), (1.2, -10.4, 1.9), (5.0, 2.4, 3.0), (6.2, 3.6, 3.2), (7.6, 3.9, 3.3)]),
            (45, "Moxton", [(0, -9.8, -3.0), (1.2, -8.4, -2.8), (4.4, 8.4, -2.1), (5.4, 10.6, -1.9), (7.6, 11.3, -1.6)]),
        ],
        "defense": [
            (0, "Kingsloe", [(0, 2.6, 0), (4.0, 2.6, 0), (5.0, 1.9, 0), (6.0, 1.0, 0), (7.6, 1.2, 0)]),
            (11, "Tavrin", [(0, 3.0, 0), (4.0, 2.8, 0.25), (5.0, 2.6, 0.35), (7.6, 1.8, 0.2)]),
            (18, "Ellorin", [(0, 3.0, 0), (4.0, 2.0, 0.1), (5.0, 1.9, 0.15), (7.6, 1.8, 0.2)]),
            (25, "Wexmar", [(0, 2.4, 0), (4.0, 2.4, 0), (5.0, 2.2, 0), (7.6, 1.8, 0.1)]),
            (55, "Bolgrin", [(0, 3.4, 0), (4.0, 1.8, 0.1), (5.0, 1.4, 0.1), (7.6, 1.0, 0)]),
        ],
        "ball": [(0.0, 5.3, 0)],
        "notes": [
            (2600, "벡슬리가 중앙으로 공을 몰고 양쪽 윙이 레인을 채웁니다. 공격 폭은 {aw}입니다."),
            (5000, "벡슬리가 톱에 도착했을 때 앞 수비와의 간격은 {gap:Vexley}, 윙의 리벤스는 {gap:Riventh}입니다. 수비가 아직 정돈되지 않은 결정 순간입니다."),
            (6000, "벡슬리는 풀업 3점을 선택했습니다. 1초 뒤 평균 최근접 수비 간격은 {nd}, 수비 폭은 {dw}입니다."),
        ],
    },
]  # fmt: skip


# --- trajectories ------------------------------------------------------------------


def sample(keys: list[tuple[float, float, float]], t: float) -> Vec:
    """Linear interpolation between (t, a, b) keys, held constant outside them."""
    if t <= keys[0][0]:
        return keys[0][1:]
    for (t0, *a), (t1, *b) in zip(keys, keys[1:]):
        if t <= t1:
            return lerp(tuple(a), tuple(b), (t - t0) / (t1 - t0))
    return keys[-1][1:]


def smooth_sample(keys: list[tuple[float, float, float]], t: float) -> Vec:
    """`sample` averaged over a bell-shaped window, so players turn without snapping."""
    n = 10
    offsets = [k / n for k in range(-n, n + 1)]
    weights = [math.cos(o * math.pi / 2) ** 2 for o in offsets]
    points = [sample(keys, t + o * SMOOTH_S) for o in offsets]
    total = sum(weights)
    return tuple(sum(w * p[i] for w, p in zip(weights, points)) / total for i in (0, 1))


class Play:
    """One authored scene, sampled by time in seconds."""

    def __init__(self, demo: dict[str, Any]) -> None:
        self.demo = demo
        self.players = [
            {"id": f"p{n:02d}", "name": name, "jersey": number, "role": role}
            for n, (role, (number, name, _)) in enumerate(
                [("attack", p) for p in demo["attack"]]
                + [("defense", p) for p in demo["defense"]],
                1,
            )
        ]

    def points(self, t: float) -> list[Vec]:
        attack = [smooth_sample(keys, t) for _, _, keys in self.demo["attack"]]
        defense = []
        for slot, (man, (_, _, keys)) in enumerate(zip(attack, self.demo["defense"])):
            if slot in self.demo.get("free", ()):
                defense.append(smooth_sample(keys, t))
                continue
            gap, help_ = smooth_sample(keys, t)
            defense.append(lerp(toward(man, RIM, gap), HELP_SPOT, help_))
        return [clamp_court(p) for p in attack + defense]

    def _in_hand(self, slot: int, t: float) -> Vec:
        return toward(self.points(t)[slot], RIM, 0.4)

    def ball(self, t: float) -> Vec:
        previous = None
        for start, end, slot in self.demo["ball"]:
            if t < start:  # in flight from the previous holder
                t0, holder = previous
                return lerp(
                    self._in_hand(holder, t0), self._in_hand(slot, start), (t - t0) / (start - t0)
                )
            if t <= end:
                return self._in_hand(slot, t)
            previous = end, slot
        t0, holder = previous
        release = self._in_hand(holder, t0)
        flight = max(math.dist(release, RIM) / SHOT_MPS, 0.3)
        return lerp(release, RIM, min((t - t0) / flight, 1.0))

    def frame(self, t_ms: int) -> dict[str, Any]:
        turn = -1 if self.demo["mirror"] else 1  # half turn about the centre spot

        def export(p: Vec) -> list[float]:
            return [round(turn * p[0], 3) + 0.0, round(turn * p[1], 3) + 0.0]

        points = [export(p) for p in self.points(t_ms / 1000)]
        return {
            "t_ms": t_ms,
            "review_state": "ready",
            "issues": [],
            "positions": [
                {"player_id": p["id"], "xy_m": xy} for p, xy in zip(self.players, points)
            ],
            "ball_xy_m": export(clamp_court(self.ball(t_ms / 1000))),
            "metrics": compute_metrics(points),
        }


# --- What-if -----------------------------------------------------------------------


def ball_path(
    model: WhatIf, action: str, steps: list[list[list[float]]], ball: Vec
) -> list[list[float]]:
    """Ball at each step; same rules as assumedBallAt in frontend/src/lib/whatif.ts."""
    start = model.start[model.handler]
    hand = ball[0] - start[0], ball[1] - start[1]

    def carried(slot: int, seconds: float) -> Vec:
        track = [model.start[slot], *(step[slot] for step in steps)]
        at = min(seconds * 1000 / STEP_MS, WHATIF_STEPS)
        i = min(int(at), WHATIF_STEPS - 1)
        x, y = lerp(track[i], track[i + 1], at - i)
        return x + hand[0], y + hand[1]

    def flight(to: Vec, speed: float) -> float:
        return min(max(math.dist(ball, to) / speed, 0.3), 1.0)

    out = []
    for n in range(1, WHATIF_STEPS + 1):
        t = n * STEP_MS / 1000
        if action == "drive":
            p = carried(model.handler, t)
        elif action == "shot":
            p = lerp(ball, model.hoop, min(t / flight(model.hoop, SHOT_MPS), 1.0))
        else:
            lands = flight(model.start[model.target], PASS_MPS)
            if t < lands:
                p = lerp(ball, carried(model.target, lands), t / lands)
            else:
                p = carried(model.target, t)
        out.append([round(c, 2) + 0.0 for c in clamp_court(p)])
    return out


def build_prediction(demo: dict[str, Any], frames: list[dict[str, Any]]) -> dict[str, Any]:
    k = next(n for n, f in enumerate(frames) if f["t_ms"] == demo["anchor_ms"])
    if k == 0 or k + WHATIF_STEPS >= len(frames):
        raise ValueError(f"{demo['id']}: no room around the What-if anchor")
    before, anchor = ([tuple(p["xy_m"]) for p in f["positions"]] for f in frames[k - 1 : k + 1])
    ball = tuple(frames[k]["ball_xy_m"])
    model = WhatIf(before, anchor, ball)
    if (model.handler, model.target) != (0, demo["target"]):
        raise ValueError(f"{demo['id']}: unexpected roles {model.handler}, {model.target}")
    paths = []
    for action in ("pass", "drive", "shot"):
        steps = model.rollout(action)
        path = {"action": action, "positions_m": steps}
        if action == "pass":
            path["target_player_id"] = f"p{model.target + 1:02d}"
        path["ball_positions_m"] = ball_path(model, action, steps, ball)
        paths.append(path)
    return {
        "label": "experimental",
        "model_version": MODEL_VERSION,
        "prediction_source": "rule_based_rollout",
        "anchor_ms": demo["anchor_ms"],
        "step_ms": STEP_MS,
        "paths": paths,
    }


# --- output ------------------------------------------------------------------------


def build_result(play: Play) -> dict[str, Any]:
    demo = play.demo
    split, end = demo["split_ms"], demo["end_ms"]
    scenes = [
        {
            "id": f"scene-{n:02d}",
            "title": title,
            "start_ms": lo,
            "end_ms": hi,
            "review_state": "ready",
            "issues": [],
            "frames": [play.frame(t) for t in range(lo, hi, STEP_MS)],
            "prediction": None,
        }
        for n, (title, lo, hi) in enumerate(
            zip(demo["scenes"], (0, split), (split, end)), 1
        )
    ]
    scenes[1]["prediction"] = build_prediction(demo, scenes[1]["frames"])
    return {
        "schema_version": 1,
        "job_id": demo["id"],
        "data_source": DATA_SOURCE,
        "clip": {
            "id": f"clip-{demo['id']}",
            "title": demo["title"],
            "duration_ms": end,
            "playback_url": None,
        },
        "sampling": {
            "interval_ms": STEP_MS,
            "court": {
                "length_m": 28,
                "width_m": 15,
                "origin": "center",
                "x_axis": "length",
                "y_axis": "width",
            },
        },
        "pipeline_meta": {
            "baseline_version": "fictional-curated-v1",
            "post_link_applied": False,
            "ball_status": "verified",
            "source_attribution": ATTRIBUTION,
            "caveat": CAVEAT,
        },
        "players": [
            {"id": p["id"], "label": f"{p['jersey']} {p['name']}", "role": p["role"]}
            for p in play.players
        ],
        "scenes": scenes,
    }


def build_demo(demo: dict[str, Any], out: Path) -> dict[str, Any]:
    play = Play(demo)
    result = build_result(play)
    notes = build_notes(SimpleNamespace(players=play.players), demo, result)
    write_json(out / demo["id"] / "result.json", result)
    write_json(out / demo["id"] / "notes.json", notes)
    return {
        "id": demo["id"],
        "title": demo["title"],
        "matchup": demo["matchup"],
        "game_date": CREATED_AT[:10],  # authoring date; there was no game
        "quarter_label": demo["quarter"],
        "summary": demo["summary"],
        "highlight_tag": demo["tag"],
        "data_source": DATA_SOURCE,
        "source_attribution": ATTRIBUTION,
        "duration_ms": demo["end_ms"],
        "scene_count": len(result["scenes"]),
        "note_count": len(notes),
        "has_video": False,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--out", type=Path, default=REPO / "data" / "demos")
    out = parser.parse_args().out

    items = [build_demo(demo, out) for demo in DEMOS]
    write_json(out / "catalog.json", {"items": items})
    write_json(
        out / "public_allowlist.json",
        {
            "schema_version": 1,
            "allow_unconfirmed_third_party_assets": False,
            "allowed_demo_ids": [item["id"] for item in items],
            "excluded_training_sources": EXCLUDED_SOURCES,
            "notes": (
                "Original fictional scenes only, built by scripts/build_curated_demos.py. "
                "NBA SportVU demos are internal-only and must not be listed here."
            ),
        },
    )
    print(f"Built {len(items)} fictional demos in {out}")


if __name__ == "__main__":
    main()
