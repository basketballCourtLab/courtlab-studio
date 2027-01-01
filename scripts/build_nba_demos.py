#!/usr/bin/env python3
# SAFETY: NBA SportVU demos are for internal use only. Never add their IDs to
# data/demos/public_allowlist.json. Output goes to the git-ignored
# data/internal/nba-demos; the public data/demos directory is refused.
"""Build the internal NBA demo library from the public 2015-16 SportVU archive.

Produces catalog.json, {demo_id}/result.json, {demo_id}/notes.json and
videos/{demo_id}.mp4. Raw archives stay in the cache directory, outside the repo.

    python3 -m venv /tmp/courtlab-demo-render-venv
    /tmp/courtlab-demo-render-venv/bin/pip install pillow
    /tmp/courtlab-demo-render-venv/bin/python -I scripts/build_nba_demos.py

Pass --json-only to rebuild the JSON and keep the existing videos (no Pillow needed).

Needs ffmpeg/ffprobe on PATH and a tar that reads .7z (macOS bsdtar).
01.14.2016.CLE.at.SAS.7z is an empty archive upstream, so SAS @ HOU stands in.
"""

from __future__ import annotations

import argparse
import json
import math
import shutil
import subprocess
import urllib.request
from bisect import bisect_right
from concurrent.futures import ProcessPoolExecutor
from functools import partial
from itertools import permutations
from pathlib import Path
from typing import Any

REPO = Path(__file__).resolve().parent.parent
PUBLIC_DEMO_DIR = REPO / "data" / "demos"
DEFAULT_OUT = REPO / "data" / "internal" / "nba-demos"
SOURCE = (
    "https://raw.githubusercontent.com/linouk23/NBA-Player-Movements/master/"
    "data/2016.NBA.Raw.SportVU.Game.Logs/"
)
CREATED_AT = "2026-01-01T00:00:00Z"
STEP_MS = 200
FPS = 25
W, H, SS = 854, 480, 2  # output size and supersampling factor
CAVEAT = (
    "선수와 공은 SportVU 실측 좌표입니다. "
    "영상은 이 좌표로 만든 프리뷰이며 중계 화면이 아닙니다. "
    "What-if 경로는 실측 위치와 속도에서 출발한 규칙 기반 가상 시나리오입니다."
)

# `rim_clock` is the game clock (s) when the ball reaches the rim; the possession
# spans `pre_ms` before it to `post_ms` after it. In note text, {aw}/{dw}/{nd} are
# the frame metrics at t_ms and {gap:Name} is that attacker's nearest-defender
# distance, so the numbers always come from the exported frame. `whatif_ms` is the
# decision moment in scene-02 where the What-if rollouts branch off.
DEMOS: list[dict[str, Any]] = [
    {
        "id": "nba-2015-xmas-cle-gsw",
        "archive": "12.25.2015.CLE.at.GSW",
        "title": "2015 크리스마스 · CLE @ GSW",
        "period": 4, "rim_clock": 207.64, "pre_ms": 13400, "post_ms": 1200,
        "attack": "CLE", "split_ms": 8000, "whatif_ms": 10400,
        "scenes": ["하프코트 진입 · 르브론 탑 아이솔레이션", "커리 스위치 공략 · 르브론 드라이브"],
        "summary": "4쿼터 승부처, 르브론이 커리 매치업에서 직접 돌파하는 대신 킥아웃 패스나 점퍼를 선택했다면 수비가 어떻게 움직였을까?",
        "tag": "아이솔레이션 · 림 어택",
        "notes": [
            (
                4800,
                "셤퍼트와 어빙이 양쪽 코너를 채워 공격 폭이 {aw}까지 벌어졌습니다. 르브론은 톱에서 이궈달라와 {gap:James} 간격을 두고 공격을 조율합니다.",
            ),
            (
                11000,
                "델라베도바가 톱으로 올라온 뒤 르브론의 최근접 수비가 그린에서 커리로 바뀌었습니다. 간격은 {gap:James}로, 바로 드라이브를 시작할 수 있는 매치업입니다.",
            ),
            (
                12800,
                "르브론이 페인트로 들어온 순간에도 셤퍼트({gap:Shumpert})와 어빙({gap:Irving})은 여유가 있습니다. 도움 수비가 깊어지면 킥아웃도 가능한 배치입니다.",
            ),
        ],
    },
    {
        "id": "nba-2016-gsw-cle",
        "archive": "01.18.2016.GSW.at.CLE",
        "title": "73승 워리어스 원정 · GSW @ CLE",
        "period": 1, "rim_clock": 452.78, "pre_ms": 14600, "post_ms": 1000,
        "attack": "GSW", "split_ms": 9200, "whatif_ms": 12200,
        "scenes": ["전개 · 그린-커리 연계", "약측 전환 · 반스 코너 슛"],
        "summary": "73승 워리어스의 코너 스윙 모션, 그린이 반스에게 패스하는 대신 직접 돌파하거나 외곽 슛을 시도했다면?",
        "tag": "스페이싱 · 볼 무브먼트",
        "notes": [
            (
                4800,
                "커리가 그린 쪽으로 올라오며 볼을 받을 준비를 합니다. 최근접 수비 간격은 평균 {nd}, 어빙과 커리는 {gap:Curry}로 CLE가 바짝 붙어 있는 구간입니다.",
            ),
            (
                11000,
                "보것이 볼을 잡은 동안 수비가 볼 쪽으로 쏠려 반대편 반스의 간격이 {gap:Barnes}까지 벌어졌습니다. 이 포제션에서 가장 먼저 봐야 할 약측 공간입니다.",
            ),
            (
                12800,
                "볼이 반스에게 도착한 시점에도 최근접 수비 모즈고프와는 {gap:Barnes} 떨어져 있습니다. 공격 폭 {aw}를 유지해 수비의 회복 거리를 길게 만든 장면입니다.",
            ),
        ],
    },
    {
        "id": "nba-2015-xmas-sas-hou",
        "archive": "12.25.2015.SAS.at.HOU",
        "title": "2015 크리스마스 · SAS @ HOU",
        "period": 1, "rim_clock": 382.35, "pre_ms": 14600, "post_ms": 1000,
        "attack": "SAS", "split_ms": 8000, "whatif_ms": 9000,
        "scenes": ["하이 세트 · 파커-던컨 연계", "약측 전환 · 그린 윙 슛"],
        "summary": "파커·던컨·알드리지의 스퍼스 모션 오펜스, 약측 대니 그린 패스 외에 중앙 돌파·미드레인지 슛 선택 시 공간 변화 비교",
        "tag": "모션 오펜스 · 약측 전환",
        "notes": [
            (
                4800,
                "그린과 레너드가 양쪽 코너로 벌려 공격 폭이 {aw}입니다. 파커는 톱에서 베벌리와 {gap:Parker} 간격을 두고 던컨의 움직임을 기다립니다.",
            ),
            (
                6600,
                "파커와 던컨이 가까이 붙으며 연계하는 구간입니다. 파커의 간격은 {gap:Parker}로 좁아졌지만, 코너의 그린은 {gap:Green} 떨어져 있습니다.",
            ),
            (
                12200,
                "알드리지의 패스가 그린에게 향하는 순간 하든과의 간격은 {gap:Green}입니다. 하든이 안쪽을 돕느라 약측 윙이 열렸으니 클로즈아웃 출발 위치를 점검해 보세요.",
            ),
        ],
    },
    {
        "id": "nba-2015-xmas-lac-lal",
        "archive": "12.25.2015.LAC.at.LAL",
        "title": "코비 마지막 크리스마스 · LAC @ LAL",
        "period": 3, "rim_clock": 379.09, "pre_ms": 14600, "post_ms": 1000,
        "attack": "LAL", "split_ms": 8000, "whatif_ms": 10400,
        "scenes": ["코비 코너 캐치 · 사이드 전개", "코비 중앙 공략 · 낸스 킥아웃"],
        "summary": "코비와 히버트의 투맨 게임, 베이스라인 낸스 킥아웃 대신 코비가 직접 페인트 돌파나 풀업 슛을 택했다면?",
        "tag": "투맨 게임 · 킥아웃",
        "notes": [
            (
                6600,
                "코비가 코너에서 볼을 잡았고 음바아무테가 {gap:Bryant} 거리에서 압박합니다. 반대편의 윌리엄스는 {gap:Williams}로 가장 여유 있는 선수입니다.",
            ),
            (
                11600,
                "히버트에게 볼을 돌려받은 코비가 중앙으로 들어오자 최근접 수비가 디안드레 조던({gap:Bryant})으로 바뀌었습니다. 빅맨이 림에서 끌려 나온 장면입니다.",
            ),
            (
                12800,
                "코비 쪽에 수비가 모인 사이 베이스라인의 낸스가 {gap:Nance Jr.} 간격으로 볼을 받습니다. 수비 폭은 {dw}로 공격 폭 {aw}의 절반에도 못 미칩니다.",
            ),
        ],
    },
]

SHORT_NAMES = {"Mbah a Moute": "Mbah"}

# jersey fill, trim, number
KITS = {
    "CLE": ("#8a1538", "#fdbb30", "#ffffff"),
    "GSW": ("#1f5fd0", "#ffc72c", "#ffffff"),
    "SAS": ("#e4e7ea", "#111417", "#111417"),
    "HOU": ("#ce1141", "#f4f4f4", "#ffffff"),
    "LAL": ("#fdb927", "#552583", "#552583"),
    "LAC": ("#1d4fae", "#ed174c", "#ffffff"),
}


# --- source data ---------------------------------------------------------------


def load_game(archive: str, cache: Path) -> dict[str, Any]:
    folder = cache / archive
    packed, unpacked = folder / f"{archive}.7z", folder / "x"
    if not packed.exists():
        folder.mkdir(parents=True, exist_ok=True)
        part = packed.with_suffix(".part")
        with urllib.request.urlopen(SOURCE + packed.name) as src, part.open("wb") as dst:
            shutil.copyfileobj(src, dst)
        part.rename(packed)
    if not list(unpacked.glob("*.json")):
        unpacked.mkdir(exist_ok=True)
        subprocess.run(["tar", "-xf", str(packed), "-C", str(unpacked)], check=True)
    (path,) = unpacked.glob("*.json")
    return json.loads(path.read_text())


def load_window(demo: dict[str, Any], cache: Path) -> dict[str, Any]:
    """The game trimmed to this possession; cached, since raw games are ~100 MB."""
    window = "-".join(str(demo[k]) for k in ("period", "rim_clock", "pre_ms", "post_ms"))
    path = cache / demo["archive"] / f"window-{window}.json"
    if path.exists():
        return json.loads(path.read_text())
    game = load_game(demo["archive"], cache)
    margin = max(demo["pre_ms"], demo["post_ms"]) / 1000 + 5
    # Same period and near rim_clock in game time; the clock only runs within a possession.
    game["events"] = [
        {
            **event,
            "moments": [
                m for m in event["moments"]
                if m[0] == demo["period"] and abs(m[2] - demo["rim_clock"]) <= margin
            ],
        }
        for event in game["events"]
    ]
    game["events"] = game["events"][:1] + [e for e in game["events"][1:] if e["moments"]]
    part = path.with_suffix(".part")
    part.write_text(json.dumps(game))
    part.rename(path)
    return game


class Possession:
    """One continuous stretch of 25 Hz tracking, sampled by ms from its start."""

    def __init__(self, game: dict[str, Any], demo: dict[str, Any]) -> None:
        event = game["events"][0]
        sides = [event["visitor"], event["home"]]
        self.away, self.home = (side["abbreviation"] for side in sides)
        self.date = game["gamedate"]
        info = {
            p["playerid"]: {
                "name": SHORT_NAMES.get(p["lastname"], p["lastname"]),
                "jersey": p["jersey"],
                "team": side["abbreviation"],
            }
            for side in sides
            for p in side["players"]
        }
        # Events overlap, so key by timestamp to deduplicate.
        moments = {
            m[1]: m
            for e in game["events"]
            for m in e["moments"]
            if m[0] == demo["period"] and len(m[5]) == 11 and m[5][0][0] == -1
        }
        rim_ts = min(moments, key=lambda ts: abs(moments[ts][2] - demo["rim_clock"]))
        self.start = rim_ts - demo["pre_ms"]
        self.duration = demo["pre_ms"] + demo["post_ms"]
        end = self.start + self.duration
        self.ts = sorted(t for t in moments if self.start - 100 <= t <= end + 100)
        self.rows = [moments[t] for t in self.ts]

        ids = [p[1] for p in self.rows[0][5][1:]]
        for a, b, m, n in zip(self.ts, self.ts[1:], self.rows, self.rows[1:]):
            if b - a > 60 or n[2] > m[2] or {p[1] for p in n[5][1:]} != set(ids):
                raise ValueError(f"{demo['id']}: tracking is not continuous at {b}")
        attack = [i for i in ids if info[i]["team"] == demo["attack"]]
        defense = [i for i in ids if i not in attack]
        if len(attack) != 5 or len(defense) != 5:
            raise ValueError(f"{demo['id']}: expected 5 v 5")
        self.order = attack + defense
        self.players = [
            {"id": f"p{n:02d}", "role": "attack" if n <= 5 else "defense", **info[pid]}
            for n, pid in enumerate(self.order, 1)
        ]

    def at(self, t_ms: float) -> dict[str, Any]:
        ts = self.start + t_ms
        i = min(max(bisect_right(self.ts, ts) - 1, 0), len(self.ts) - 2)
        k = min(max((ts - self.ts[i]) / (self.ts[i + 1] - self.ts[i]), 0.0), 1.0)
        a, b = self.rows[i], self.rows[i + 1]
        pa, pb = ({p[1]: p[2:4] for p in m[5][1:]} for m in (a, b))

        def mix(u: list[float], v: list[float]) -> tuple[float, ...]:
            return tuple(x + (y - x) * k for x, y in zip(u, v))

        return {
            "clock": a[2],
            "shot": a[3],
            "ball": mix(a[5][0][2:5], b[5][0][2:5]),
            "players": [mix(pa[p], pb[p]) for p in self.order],
        }


# --- result.json / notes.json ----------------------------------------------------


def to_court(x_ft: float, y_ft: float) -> list[float]:
    x = (x_ft / 94.0 - 0.5) * 28.0
    y = (0.5 - y_ft / 50.0) * 15.0
    return [round(min(max(x, -14.0), 14.0), 3), round(min(max(y, -7.5), 7.5), 3)]


def compute_metrics(points: list[list[float]]) -> dict[str, float]:
    """Same formulas as backend/app/worker.py::_compute_metrics."""
    attack, defense = points[:5], points[5:]
    ay, dy = [p[1] for p in attack], [p[1] for p in defense]
    nearest = [min(math.dist(a, d) for d in defense) for a in attack]
    return {
        "attack_width_m": round(max(ay) - min(ay), 3),
        "defense_width_m": round(max(dy) - min(dy), 3),
        "attack_mean_nearest_defender_m": round(sum(nearest) / 5, 3),
    }


def build_frame(pos: Possession, t_ms: int) -> dict[str, Any]:
    state = pos.at(t_ms)
    points = [to_court(*p) for p in state["players"]]
    return {
        "t_ms": t_ms,
        "review_state": "ready",
        "issues": [],
        "positions": [
            {"player_id": p["id"], "xy_m": xy} for p, xy in zip(pos.players, points)
        ],
        "ball_xy_m": to_court(*state["ball"][:2]),
        "metrics": compute_metrics(points),
    }


# --- What-if rollouts ------------------------------------------------------------
# Rule-based, not learned: each action gives every player a goal, and players steer
# there from their observed position and velocity under speed and acceleration caps.

Vec = tuple[float, float]
WHATIF_STEPS = 5
SUBSTEPS = 10  # integration steps per STEP_MS
MAX_ACCEL = 9.0  # m/s^2
MAX_X, MAX_Y = 13.6, 7.1


def clamp_court(p: Vec) -> Vec:
    return min(max(p[0], -MAX_X), MAX_X), min(max(p[1], -MAX_Y), MAX_Y)


def toward(a: Vec, b: Vec, metres: float) -> Vec:
    """The point `metres` from a in the direction of b (negative: away from b)."""
    d = math.dist(a, b) or 1.0
    return a[0] + (b[0] - a[0]) / d * metres, a[1] + (b[1] - a[1]) / d * metres


def lerp(a: Vec, b: Vec, k: float) -> Vec:
    return a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k


def cap(v: Vec, limit: float) -> Vec:
    n = math.hypot(*v)
    return v if n <= limit else (v[0] * limit / n, v[1] * limit / n)


class WhatIf:
    """Roles at the anchor frame, and each player's (goal, top speed) per action."""

    def __init__(self, before: list[Vec], anchor: list[Vec], ball: Vec) -> None:
        self.start = anchor
        dt = STEP_MS / 1000
        # Backward difference: the rollout must not peek at the observed future.
        self.velocity = [
            cap(((b[0] - a[0]) / dt, (b[1] - a[1]) / dt), 6.0)
            for a, b in zip(before, anchor)
        ]
        attack, defense = anchor[:5], anchor[5:]
        self.hoop = (math.copysign(12.425, sum(p[0] for p in attack)), 0.0)
        self.handler = min(range(5), key=lambda i: math.dist(attack[i], ball))
        # One-to-one matchups with the smallest total distance.
        pairs = min(
            permutations(range(5)),
            key=lambda perm: sum(math.dist(attack[i], defense[d]) for i, d in enumerate(perm)),
        )
        self.guard = {i: d + 5 for i, d in enumerate(pairs)}  # attacker -> defender
        self.others = sorted(
            (i for i in range(5) if i != self.handler),
            key=lambda i: math.dist(attack[i], self.hoop),
        )  # off-ball attackers, nearest the rim first

        def pass_value(i: int) -> float:
            openness = min(math.dist(attack[i], d) for d in defense)
            weak_side = attack[i][1] * attack[self.handler][1] < 0
            return openness + 1.5 * weak_side

        perimeter = [i for i in self.others if math.dist(attack[i], self.hoop) > 4.0]
        self.target = max(perimeter or self.others, key=pass_value)

    def _space_out(self, i: int, metres: float) -> Vec:
        """Slide toward the near sideline while easing off the rim."""
        x, y = self.start[i]
        side = math.copysign(1.0, y)
        return clamp_court((x - math.copysign(0.3 * metres, self.hoop[0]), y + side * metres))

    def goals(self, action: str, now: list[Vec]) -> list[tuple[Vec, float]]:
        out = {"pass": self._pass, "drive": self._drive, "shot": self._shot}[action](now)
        return [out[i] for i in range(10)]

    def _pass(self, now: list[Vec]) -> dict[int, tuple[Vec, float]]:
        h, t, hoop = self.handler, self.target, self.hoop
        side = math.copysign(1.0, self.start[t][1])
        out = {h: (toward(self.start[h], hoop, -0.5), 2.5), t: (self._space_out(t, 0.9), 4.0)}
        for i in self.others:
            if i != t:
                out[i] = (self._space_out(i, 1.8), 4.0)
        for i, d in self.guard.items():
            if i == t:  # hard closeout
                out[d] = (toward(now[t], hoop, 0.9), 6.2)
            else:  # shift with the ball, sagging off the man
                sag = lerp(self.start[i], hoop, 0.3)
                out[d] = ((sag[0], sag[1] + 1.2 * side), 4.0)
        return out

    def _drive(self, now: list[Vec]) -> dict[int, tuple[Vec, float]]:
        h, hoop = self.handler, self.hoop
        out = {h: (toward(hoop, now[h], 0.6), 6.2)}
        for i in self.others:
            out[i] = (self._space_out(i, 0.8), 3.0)
        on_ball = self.guard[h]
        out[on_ball] = (toward(now[h], hoop, 0.9), 5.6)
        helpers = [d for d in self.guard.values() if d != on_ball]
        rim = min(helpers, key=lambda d: math.dist(self.start[d], hoop))
        out[rim] = (toward(hoop, now[h], 1.3), 5.0)
        helpers.remove(rim)
        lane = lerp(self.start[h], hoop, 0.6)
        nearest = min(helpers, key=lambda d: math.dist(self.start[d], lane))
        out[nearest] = (lane, 5.0)
        helpers.remove(nearest)
        for d in helpers:  # sink toward the paint, leaving the shooters
            out[d] = (lerp(self.start[d], toward(hoop, (0.0, 0.0), 2.5), 0.4), 4.0)
        return out

    def _shot(self, now: list[Vec]) -> dict[int, tuple[Vec, float]]:
        h, hoop = self.handler, self.hoop
        vx, vy = self.velocity[h]
        x, y = self.start[h]
        out = {h: (clamp_court((x + 0.15 * vx, y + 0.15 * vy)), 2.0)}
        crash, back = self.others[:2], self.others[2:]
        for i in crash:
            out[i] = (toward(hoop, self.start[i], 1.6), 5.0)
        for i in back:
            bx, by = self.start[i]
            out[i] = ((bx - math.copysign(4.0, hoop[0]), by * 0.7), 5.0)
        for i, d in self.guard.items():
            if i == h:
                out[d] = (toward(now[h], hoop, 0.6), 6.2)
            else:  # get inside position between the man and the rim
                out[d] = (toward(hoop, self.start[i], 2.3 if i in crash else 2.6), 4.5)
        return out

    def rollout(self, action: str) -> list[list[list[float]]]:
        dt = STEP_MS / 1000 / SUBSTEPS
        now, velocity = list(self.start), list(self.velocity)
        steps = []
        for n in range(1, WHATIF_STEPS * SUBSTEPS + 1):
            nxt = []
            for i, (goal, speed) in enumerate(self.goals(action, now)):
                p, v = now[i], velocity[i]
                want = cap(((goal[0] - p[0]) / 0.35, (goal[1] - p[1]) / 0.35), speed)
                for j, q in enumerate(now):  # bodies do not overlap
                    gap = math.dist(p, q)
                    if j != i and 0 < gap < 0.8:
                        push = 6.0 * (1 - gap / 0.8) / gap
                        want = want[0] + (p[0] - q[0]) * push, want[1] + (p[1] - q[1]) * push
                want = cap(want, 6.2)
                dv = cap((want[0] - v[0], want[1] - v[1]), MAX_ACCEL * dt)
                velocity[i] = v = (v[0] + dv[0], v[1] + dv[1])
                nxt.append(clamp_court((p[0] + v[0] * dt, p[1] + v[1] * dt)))
            now = nxt
            if n % SUBSTEPS == 0:
                steps.append([[round(x, 2), round(y, 2)] for x, y in now])
        return steps


def build_prediction(frames: list[dict[str, Any]], anchor_ms: int) -> dict[str, Any]:
    k = next(n for n, f in enumerate(frames) if f["t_ms"] == anchor_ms)
    if k == 0 or k + WHATIF_STEPS >= len(frames):
        raise ValueError(f"no room around What-if anchor {anchor_ms}")
    before, anchor = ([tuple(p["xy_m"]) for p in f["positions"]] for f in frames[k - 1 : k + 1])
    model = WhatIf(before, anchor, tuple(frames[k]["ball_xy_m"]))
    return {
        "label": "experimental",
        "model_version": "playif-whatif-demo-v1",
        "anchor_ms": anchor_ms,
        "step_ms": STEP_MS,
        "paths": [
            {"action": action, "positions_m": model.rollout(action)}
            for action in ("pass", "drive", "shot")
        ],
    }


def build_result(pos: Possession, demo: dict[str, Any]) -> dict[str, Any]:
    split, end = demo["split_ms"], pos.duration
    scenes = [
        {
            "id": f"scene-{n:02d}",
            "title": title,
            "start_ms": lo,
            "end_ms": hi,
            "review_state": "ready",
            "issues": [],
            "frames": [build_frame(pos, t) for t in range(lo, hi, STEP_MS)],
            "prediction": None,
        }
        for n, (title, lo, hi) in enumerate(
            zip(demo["scenes"], (0, split), (split, end)), 1
        )
    ]
    scenes[1]["prediction"] = build_prediction(scenes[1]["frames"], demo["whatif_ms"])
    return {
        "schema_version": 1,
        "job_id": demo["id"],
        "data_source": "nba_sportvu_demo",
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
            "baseline_version": "sportvu-15-16-preprocessed",
            "post_link_applied": False,
            "ball_status": "verified",
            "source_attribution": (
                "2015–16 NBA SportVU Open Tracking Archive "
                "(linouk23/NBA-Player-Movements)"
            ),
            "caveat": CAVEAT,
        },
        "players": [
            {"id": p["id"], "label": f"{p['jersey']} {p['name']}", "role": p["role"]}
            for p in pos.players
        ],
        "scenes": scenes,
    }


def build_notes(
    pos: Possession, demo: dict[str, Any], result: dict[str, Any]
) -> list[dict[str, Any]]:
    notes = []
    for n, (t_ms, text) in enumerate(demo["notes"], 1):
        scene = next(s for s in result["scenes"] if s["start_ms"] <= t_ms < s["end_ms"])
        frame = next(f for f in scene["frames"] if f["t_ms"] == t_ms)
        m = frame["metrics"]
        points = [p["xy_m"] for p in frame["positions"]]
        values = {
            "{aw}": m["attack_width_m"],
            "{dw}": m["defense_width_m"],
            "{nd}": m["attack_mean_nearest_defender_m"],
        }
        for player, xy in zip(pos.players[:5], points):
            gap = min(math.dist(xy, d) for d in points[5:])
            values[f"{{gap:{player['name']}}}"] = gap
        for key, value in values.items():
            text = text.replace(key, f"{value:.1f}m")
        if "{" in text:
            raise ValueError(f"{demo['id']}: unresolved placeholder in note {n}")
        notes.append(
            {
                "id": f"note-{demo['id']}-{n:02d}",
                "job_id": demo["id"],
                "scene_id": scene["id"],
                "t_ms": t_ms,
                "text": text,
                "created_at": CREATED_AT,
            }
        )
    return notes


def catalog_item(
    pos: Possession, demo: dict[str, Any], result: dict[str, Any], note_count: int
) -> dict[str, Any]:
    clock = int(pos.at(0)["clock"])
    return {
        "id": demo["id"],
        "title": demo["title"],
        "matchup": f"{pos.away} @ {pos.home}",
        "game_date": pos.date,
        "quarter_label": f"Q{demo['period']} · {clock // 60:02d}:{clock % 60:02d}",
        "summary": demo["summary"],
        "highlight_tag": demo["tag"],
        "data_source": "nba_sportvu_demo",
        "source_attribution": "2015–16 NBA SportVU Open Tracking",
        "duration_ms": pos.duration,
        "scene_count": len(result["scenes"]),
        "note_count": note_count,
        "has_video": True,
    }


# --- preview video ---------------------------------------------------------------
# Drawn in real NBA feet (94 x 50 court, NBA lines). y=0 is the near sideline, which
# is also the bottom edge of the CourtLab 2D board, so both views share orientation.


class Camera:
    """Pinhole camera on the near sideline that pans with the play."""

    EYE = (47.0, -66.0, 44.0)
    FOCAL = 1130.0 * SS

    def __init__(self, target_x: float) -> None:
        fwd = [target_x - self.EYE[0], 21.0 - self.EYE[1], 3.0 - self.EYE[2]]
        n = math.hypot(*fwd)
        self.f = [c / n for c in fwd]
        n = math.hypot(self.f[0], self.f[1])
        self.r = (self.f[1] / n, -self.f[0] / n, 0.0)
        r, f = self.r, self.f
        self.u = (r[1] * f[2], -r[0] * f[2], r[0] * f[1] - r[1] * f[0])

    def project(self, x: float, y: float, z: float = 0.0) -> tuple[float, float, float]:
        d = (x - self.EYE[0], y - self.EYE[1], z - self.EYE[2])
        depth = sum(a * b for a, b in zip(d, self.f))
        scale = self.FOCAL / depth
        sx = W * SS / 2 + scale * sum(a * b for a, b in zip(d, self.r))
        sy = H * SS * 0.49 - scale * sum(a * b for a, b in zip(d, self.u))
        return sx, sy, scale  # scale: pixels per foot at this depth


def arc(cx: float, cy: float, r: float, a0: float, a1: float) -> list[tuple[float, float]]:
    steps = 48
    angles = [math.radians(a0 + (a1 - a0) * i / steps) for i in range(steps + 1)]
    return [(cx + r * math.cos(a), cy + r * math.sin(a)) for a in angles]


def court_lines() -> list[list[tuple[float, float]]]:
    lines = [
        [(0, 0), (94, 0), (94, 50), (0, 50), (0, 0)],
        [(47, 0), (47, 50)],
        arc(47, 25, 6, 0, 360),
        arc(47, 25, 2, 0, 360),
    ]
    corner = math.degrees(math.asin(22 / 23.75))
    half = [
        [(0, 3), *arc(5.25, 25, 23.75, -corner, corner), (0, 47)],
        [(0, 17), (19, 17), (19, 33), (0, 33)],
        arc(19, 25, 6, 0, 360),
        arc(5.25, 25, 4, -90, 90),
    ]
    return lines + half + [[(94 - x, y) for x, y in line] for line in half]


def smooth(values: list[float], radius: int) -> list[float]:
    out = []
    for i in range(len(values)):
        lo, hi = max(0, i - radius), min(len(values), i + radius + 1)
        weights = [math.exp(-2.0 * ((j - i) / radius) ** 2) for j in range(lo, hi)]
        out.append(sum(w * v for w, v in zip(weights, values[lo:hi])) / sum(weights))
    return out


class Renderer:
    def __init__(self, pos: Possession, demo: dict[str, Any]) -> None:
        from PIL import Image, ImageDraw, ImageFont

        self.Image, self.ImageDraw, self.ImageFont = Image, ImageDraw, ImageFont
        self.pos, self.demo = pos, demo
        self.fonts: dict[int, Any] = {}
        self.lines = court_lines()
        self.kits = [KITS[p["team"]] for p in pos.players]
        count = pos.duration * FPS // 1000
        self.states = [pos.at(i * 1000 / FPS) for i in range(count)]
        self.pan = smooth(
            [min(max(47 + 0.62 * (s["ball"][0] - 47), 24), 70) for s in self.states], 30
        )
        self.handlers = self._ball_handlers()
        self.backdrop = self._backdrop()

    def font(self, px: float) -> Any:
        size = max(8, round(px))
        if size not in self.fonts:
            path = Path("/System/Library/Fonts/Supplemental/Arial Bold.ttf")
            self.fonts[size] = (
                self.ImageFont.truetype(str(path), size)
                if path.exists()
                else self.ImageFont.load_default(size)
            )
        return self.fonts[size]

    def _ball_handlers(self) -> list[int | None]:
        """Attacker holding the ball, held through brief dribble separation."""
        out: list[int | None] = []
        current, away = None, 0
        for s in self.states:
            bx, by, bz = s["ball"]
            dist, who = min(
                (math.dist((bx, by), p), i) for i, p in enumerate(s["players"][:5])
            )
            if current is not None and math.dist((bx, by), s["players"][current]) < 2.6:
                away = 0  # a screener brushing past does not take over the ball
            elif dist < 2.6 and bz < 8.5:
                current, away = who, 0
            else:
                away += 1
                if away > 6:
                    current = None
            out.append(current)
        return out

    def _backdrop(self) -> Any:
        img = self.Image.new("RGB", (W * SS, H * SS))
        draw = self.ImageDraw.Draw(img)
        for y in range(H * SS):
            k = y / (H * SS)
            draw.line(
                [(0, y), (W * SS, y)],
                fill=(int(13 + 12 * k), int(17 + 13 * k), int(24 + 14 * k)),
            )
        return img

    def _court(self, draw: Any, cam: Camera) -> None:
        def poly(points: list[tuple[float, float]], fill: str) -> None:
            draw.polygon([cam.project(x, y)[:2] for x, y in points], fill=fill)

        def rect(x0: float, y0: float, x1: float, y1: float, fill: str) -> None:
            poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], fill)

        rect(-7, -6, 101, 56, "#1b2836")
        rect(0, 0, 94, 50, "#6b452b")
        for i in range(0, 20, 2):
            rect(0, i * 2.5, 94, i * 2.5 + 2.5, "#70492e")
        for x0, x1 in ((0, 19), (75, 94)):
            rect(x0, 17, x1, 33, "#27435c")
        for line in self.lines:
            draw.line(
                [cam.project(x, y)[:2] for x, y in line],
                fill="#eadfce", width=2 * SS, joint="curve",
            )

    def _hoop(self, draw: Any, cam: Camera, left: bool) -> None:
        def pt(x: float, y: float, z: float) -> tuple[float, float]:
            return cam.project(x if left else 94 - x, y, z)[:2]

        draw.line([pt(-4, 25, 0), pt(-4, 25, 9), pt(4, 25, 11)], fill="#56616d", width=5 * SS)
        board = [pt(4, 22, 9), pt(4, 28, 9), pt(4, 28, 12.5), pt(4, 22, 12.5)]
        draw.polygon(board, fill="#8fa3b5")
        draw.line([*board, board[0]], fill="#ffffff", width=2 * SS)
        rim = arc(5.25, 25, 0.75, 0, 360)
        for x, y in rim[::6]:
            draw.line(
                [pt(x, y, 10), pt(5.25 + (x - 5.25) * 0.55, 25 + (y - 25) * 0.55, 8.5)],
                fill="#dfe5ea", width=SS,
            )
        draw.line([pt(x, y, 10) for x, y in rim], fill="#ff6a2b", width=2 * SS + 1)

    def _player(self, draw: Any, cam: Camera, i: int, xy: tuple[float, float]) -> None:
        fill, trim, ink = self.kits[i]
        x, y, s = cam.project(*xy)
        jersey = self.pos.players[i]["jersey"]

        def box(x0: float, z0: float, x1: float, z1: float, r: float, **kw: Any) -> None:
            draw.rounded_rectangle(
                [x + x0 * s, y - z1 * s, x + x1 * s, y - z0 * s], radius=r * s, **kw
            )

        skin = "#c99a78"
        box(-0.75, 0, -0.12, 2.4, 0.25, fill=skin)
        box(0.12, 0, 0.75, 2.4, 0.25, fill=skin)
        box(-1.45, 2.7, -0.95, 4.9, 0.25, fill=skin)
        box(0.95, 2.7, 1.45, 4.9, 0.25, fill=skin)
        box(-1.05, 1.7, 1.05, 5.2, 0.45, fill=fill, outline=trim, width=round(1.4 * SS))
        draw.ellipse([x - 0.55 * s, y - 6.5 * s, x + 0.55 * s, y - 5.3 * s], fill=skin)
        draw.text((x, y - 3.65 * s), jersey, font=self.font(1.75 * s), fill=ink, anchor="mm")

    def _tag(self, draw: Any, cam: Camera, i: int, xy: tuple[float, float]) -> None:
        x, y, s = cam.project(*xy)
        text = self.pos.players[i]["name"].upper()
        font, cy = self.font(11 * SS), y - 7.7 * s
        half = draw.textlength(text, font=font) / 2 + 6 * SS
        draw.rounded_rectangle(
            [x - half, cy - 8 * SS, x + half, cy + 8 * SS], radius=3 * SS, fill="#0c1118"
        )
        draw.text((x, cy), text, font=font, fill="#ffffff", anchor="mm")

    def _scoreboard(self, draw: Any, state: dict[str, Any]) -> None:
        def text(x: float, value: str, size: float, fill: str, anchor: str = "mm") -> None:
            draw.text((x * SS, 27 * SS), value, font=self.font(size * SS), fill=fill, anchor=anchor)

        def rect(x0: float, x1: float, fill: str) -> None:
            draw.rectangle([x0 * SS, 12 * SS, x1 * SS, 42 * SS], fill=fill)

        clock, shot = state["clock"], state["shot"]
        rect(182, 672, "#0c1118")
        for x0, team in ((182, self.pos.away), (268, self.pos.home)):
            fill, trim, ink = KITS[team]
            rect(x0, x0 + 72, fill)
            rect(x0, x0 + 4, trim)
            text(x0 + 38, team, 17, ink)
        text(261, "@", 12, "#9fb0c0")
        text(394, self.pos.date.replace("-", "."), 13, "#c4d0db")
        text(474, f"Q{self.demo['period']}", 15, "#ffffff")
        text(543, f"{int(clock // 60)}:{int(clock % 60):02d}", 20, "#ffffff")
        rect(590, 672, "#1a2430")
        text(600, "SHOT", 10, "#9fb0c0", "lm")
        if shot is not None:
            text(651, str(math.ceil(shot)), 19, "#ff9a3c")

    def frame(self, n: int) -> Any:
        state = self.states[n]
        cam = Camera(self.pan[n])
        img = self.backdrop.copy()
        draw = self.ImageDraw.Draw(img)
        self._court(draw, cam)

        shadows = self.Image.new("L", img.size, 0)
        sdraw = self.ImageDraw.Draw(shadows)
        bx, by, bz = state["ball"]
        spots = [(p, 1.5, 120) for p in state["players"]] + [((bx, by), 0.65, 150)]
        for (px, py), radius, alpha in spots:
            x, y, s = cam.project(px, py)
            sdraw.ellipse(
                [x - radius * s, y - radius * 0.42 * s, x + radius * s, y + radius * 0.42 * s],
                fill=alpha,
            )
        img.paste("#000000", mask=shadows)

        # Painter's algorithm: farthest from the near sideline first.
        def ball() -> None:
            trail = [cam.project(*s["ball"]) for s in self.states[max(0, n - 10) : n + 1]]
            for k, (a, b) in enumerate(zip(trail, trail[1:]), 1):
                shade = k / len(trail)
                colour = tuple(int(c0 + (c1 - c0) * shade)
                               for c0, c1 in zip((112, 73, 46), (255, 168, 72)))
                draw.line([a[:2], b[:2]], fill=colour, width=max(1, round(4 * SS * shade)))
            x, y, s = cam.project(bx, by, bz)
            r = 0.55 * s
            draw.ellipse([x - r, y - r, x + r, y + r], fill="#ff8a1f",
                         outline="#7a3500", width=SS)

        items = [
            (xy[1], lambda i=i, xy=xy: self._player(draw, cam, i, xy))
            for i, xy in enumerate(state["players"])
        ]
        items += [(25.0, lambda side=side: self._hoop(draw, cam, side)) for side in (True, False)]
        for _, paint in sorted(items, key=lambda item: -item[0]):
            paint()
        ball()  # always on top: following the ball matters more than occlusion

        handler = self.handlers[n]
        if handler is not None:
            self._tag(draw, cam, handler, state["players"][handler])
        self._scoreboard(draw, state)
        draw.text(
            ((W - 12) * SS, (H - 11) * SS), "SportVU 25Hz Coordinate Preview · CourtLab",
            font=self.font(10.5 * SS), fill="#93a3b2", anchor="rs",
        )
        return img.resize((W, H), self.Image.Resampling.LANCZOS)


def render_video(pos: Possession, demo: dict[str, Any], out: Path) -> None:
    renderer = Renderer(pos, demo)
    cmd = [
        "ffmpeg", "-y", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
        "-c:v", "libx264", "-preset", "medium", "-crf", "28",
        "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(out),
    ]  # fmt: skip
    with subprocess.Popen(cmd, stdin=subprocess.PIPE) as proc:
        assert proc.stdin is not None
        for n in range(len(renderer.states)):
            proc.stdin.write(renderer.frame(n).tobytes())
        proc.stdin.close()
        if proc.wait() != 0:
            raise RuntimeError(f"ffmpeg failed for {demo['id']}")


def check_video(path: Path, duration_ms: int) -> str:
    probe = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries",
         "stream=codec_name,pix_fmt,width,height,r_frame_rate:format=duration",
         "-of", "json", str(path)],
        check=True, capture_output=True, text=True,
    )  # fmt: skip
    data = json.loads(probe.stdout)
    stream, seconds = data["streams"][0], float(data["format"]["duration"])
    actual = (stream["codec_name"], stream["pix_fmt"], stream["width"], stream["height"])
    if actual != ("h264", "yuv420p", W, H) or abs(seconds * 1000 - duration_ms) > 100:
        raise RuntimeError(f"{path.name}: unexpected video {actual}, {seconds}s")
    return f"{actual} {stream['r_frame_rate']}fps {seconds:.2f}s"


# --- entry point -----------------------------------------------------------------


def write_json(path: Path, data: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def build_demo(demo: dict[str, Any], cache: Path, out: Path, video: bool) -> dict[str, Any]:
    pos = Possession(load_window(demo, cache), demo)
    result = build_result(pos, demo)
    notes = build_notes(pos, demo, result)
    write_json(out / demo["id"] / "result.json", result)
    write_json(out / demo["id"] / "notes.json", notes)
    item = catalog_item(pos, demo, result, len(notes))
    status = "video skipped"
    if video:
        path = out / "videos" / f"{demo['id']}.mp4"
        path.parent.mkdir(parents=True, exist_ok=True)
        render_video(pos, demo, path)
        status = f"{check_video(path, pos.duration)} {path.stat().st_size // 1024} KB"
    print(f"{demo['id']}: {item['quarter_label']} {pos.duration} ms, {status}", flush=True)
    return item


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cache", type=Path, default=Path("/tmp/nba-sportvu-cache"))
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    parser.add_argument(
        "--json-only", "--skip-video", "--skip-videos", dest="json_only",
        action="store_true", help="only rebuild JSON and keep the existing videos",
    )  # fmt: skip
    args = parser.parse_args(argv)
    if args.out.resolve().is_relative_to(PUBLIC_DEMO_DIR.resolve()):
        raise SystemExit(
            f"--out {args.out}: NBA SportVU assets are internal-only and cannot be "
            f"written to the public demo directory. Use {DEFAULT_OUT} or another "
            "private directory."
        )
    return args


def main() -> None:
    args = parse_args()
    job = partial(build_demo, cache=args.cache, out=args.out, video=not args.json_only)
    with ProcessPoolExecutor(max_workers=len(DEMOS)) as pool:
        items = list(pool.map(job, DEMOS))
    write_json(args.out / "catalog.json", {"items": items})


if __name__ == "__main__":
    main()
