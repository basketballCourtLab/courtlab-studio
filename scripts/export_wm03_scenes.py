"""Export CONTRACT v1 + rich metadata scenes using trained WM-03 B_rel512 checkpoint.

Runs on gpu-server against held-out Fold-0 validation games (179612, 184439) so the
sealed WM-03 test split (188630, 191313) remains untouched. Outputs balanced scenes
across pass, drive, and shot with:
- CONTRACT.md v1 required fields (version, id, action, scores, actual, paths)
- B_rel512 actor probabilities, 4-mode weights & trajectories, prior-adjusted scores
- 2s observed history (with null preserved for missing/occluded frames)
- SkillCorner dynamic_events metadata (clock, score, outcome, screen, region)
- Top-3 similar historical scenes (preferring contrasting action at anchor)
"""

from __future__ import annotations

import argparse
import collections
import gzip
import json
import math
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
import torch
from torch import nn

REV = "4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66"
ACTIONS = ["pass", "drive", "shot"]
TRAIN_PRIOR = [1262 / 2067, 273 / 2067, 532 / 2067]


@dataclass(frozen=True)
class Config:
    name: str
    width: int = 512
    exponent: float = 0.0
    actor: bool = True
    pooling: bool = True
    focus: bool = True
    relation: bool = True
    modes: int = 4


class World(nn.Module):
    """Exact WM-03 B_rel512 architecture from courtlab-ai/wm03.py."""

    def __init__(self, c: Config):
        super().__init__()
        self.cfg = c
        d = c.width
        self.time = nn.GRU(14, d, num_layers=2, batch_first=True, dropout=0.15)
        self.space = nn.Sequential(
            *[
                nn.TransformerEncoderLayer(
                    d, 8, 3 * d, 0.15, activation="gelu", batch_first=True, norm_first=True
                )
                for _ in range(3)
            ],
            nn.LayerNorm(d),
        )
        self.choice = nn.Sequential(nn.Linear(3 * d, d), nn.GELU(), nn.Dropout(0.15), nn.Linear(d, 3))
        self.action = nn.Embedding(3, d)
        self.mode = nn.Embedding(c.modes, d)
        self.rank = nn.Linear(d, c.modes) if c.modes > 1 else None
        self.cell = nn.GRUCell(2 * d + 4, d)
        self.step = nn.Sequential(nn.LayerNorm(d), nn.Linear(d, 2))
        if c.actor:
            self.actor_head = nn.Sequential(nn.Linear(d, d // 2), nn.GELU(), nn.Linear(d // 2, 1))
        if c.relation:
            self.edges = nn.Sequential(nn.Linear(5, 32), nn.GELU(), nn.Linear(32, 1))
            self.register_buffer("side", (torch.arange(10) // 5).float(), persistent=False)

    def encode(self, x: torch.Tensor) -> torch.Tensor:
        b, t, n, _ = x.shape
        valid = x.isfinite().all(-1)
        xy = x.nan_to_num()
        velocity = torch.zeros_like(xy)
        v_ok = torch.zeros_like(valid)
        v_ok[:, 1:] = valid[:, 1:] & valid[:, :-1]
        velocity[:, 1:] = 5 * (xy[:, 1:] - xy[:, :-1]) * v_ok[:, 1:].unsqueeze(-1)
        acc = torch.zeros_like(xy)
        a_ok = torch.zeros_like(valid)
        a_ok[:, 2:] = v_ok[:, 2:] & v_ok[:, 1:-1]
        acc[:, 2:] = 5 * (velocity[:, 2:] - velocity[:, 1:-1]) * a_ok[:, 2:].unsqueeze(-1)
        role = torch.eye(3, device=x.device)[[0] * 5 + [1] * 5 + [2]].expand(b, t, n, 3)
        d = torch.linalg.vector_norm(xy.unsqueeze(3) - xy.unsqueeze(2), dim=-1)
        neighbors = valid.unsqueeze(3) & valid.unsqueeze(2) & ~torch.eye(n, dtype=torch.bool, device=x.device)
        d = d.masked_fill(~neighbors, 35.0)
        gaps = torch.stack([d[..., :5].amin(-1), d[..., 5:10].amin(-1)], -1)
        flags = torch.stack([valid, v_ok, a_ok], -1).float()
        z = torch.cat([xy / 14, (velocity / 10).clamp(-2, 2), (acc / 20).clamp(-2, 2), flags, role, gaps / 35], -1)
        _, h = self.time(z.transpose(1, 2).reshape(b * n, t, 14))
        return self.space(h[-1].reshape(b, n, self.cfg.width))

    def forward(self, x: torch.Tensor):
        c = self.cfg
        b, d, k = len(x), c.width, c.modes
        z = self.encode(x)
        actor = self.actor_head(z[:, :5]).squeeze(-1) if c.actor else z.new_zeros(b, 5)
        attack = z[:, :5].mean(1)
        if c.pooling:
            attack = (actor.softmax(-1)[:, :, None] * z[:, :5]).sum(1)
        logits = self.choice(torch.cat([attack, z[:, 5:10].mean(1), z[:, 10]], -1))
        cond = self.action.weight[None, :, None, None, :] + self.mode.weight[None, None, :, None, :]
        rank = self.rank(torch.tanh(z.mean(1, keepdim=True) + self.action.weight[None])) if k > 1 else z.new_zeros(b, 3, 1)
        h = z[:, :10][:, None, None].expand(b, 3, k, 10, d)
        pos = x[:, -1, :10][:, None, None].expand(b, 3, k, 10, 2)
        vel = (x[:, -1, :10] - x[:, -2, :10]).nan_to_num()[:, None, None].expand_as(pos)
        eye = torch.eye(10, dtype=torch.bool, device=x.device)
        path = []
        for _ in range(5):
            p = pos.contiguous().flatten(0, 2)
            dist = torch.cdist(p, p)
            attn = -dist / 3.0
            if c.relation:
                side = self.side
                same = (side[:, None] == side[None, :]).float().expand_as(dist)
                features = torch.cat(
                    [(p[:, None] - p[:, :, None]) / 14, (dist / 14).unsqueeze(-1), same.unsqueeze(-1), side.expand_as(dist).unsqueeze(-1)],
                    -1,
                )
                attn = attn + self.edges(features).squeeze(-1)
            weights = attn.masked_fill(eye, -torch.inf).softmax(-1)
            neighbors = torch.bmm(weights, h.reshape(-1, 10, d)).reshape_as(h)
            u = torch.cat([neighbors, cond.expand_as(h), pos / 14, vel], -1)
            h = self.cell(u.reshape(-1, 2 * d + 4), h.reshape(-1, d)).reshape_as(h)
            vel = 2 * torch.tanh(self.step(h))
            pos = pos + vel
            path.append(pos)
        return logits, rank, torch.stack(path, dim=3), actor


def round_xy(arr: np.ndarray) -> list[Any]:
    out = []
    for frame in arr:
        f_out = []
        for pt in frame:
            if np.isfinite(pt).all():
                f_out.append([round(float(pt[0]), 3), round(float(pt[1]), 3)])
            else:
                f_out.append(None)
        out.append(f_out)
    return out


def round_nested(arr: np.ndarray) -> list[Any]:
    return np.round(arr, 3).tolist()


def extract_game_windows(source_dir: Path, game: int) -> list[dict[str, Any]]:
    game_dir = source_dir / REV / str(game)
    events = json.loads((game_dir / f"{game}_dynamic_events.json").read_bytes())
    chances = {str(c["id"]): c for c in events["chances"]}

    picks_by_chance = {str(p.get("chanceId")) for p in events.get("picks", [])}
    offball_by_chance = {str(p.get("chanceId")) for p in events.get("off_ball_screens", [])}

    windows = []
    wanted = set()
    for label, table in enumerate(["passes", "drives", "shots"]):
        for e in events[table]:
            c = chances.get(str(e.get("chanceId")))
            at = e.get("startFrame")
            if at is None:
                at = e.get("frame")
            if not c or not c.get("usable") or at is None or at - 55 < c["startFrame"]:
                continue
            if any(not c.get(k) or len(c[k]) != 5 or None in c[k] for k in ("offPlayerIds", "defPlayerIds")):
                continue
            ids = [str(i) for key in ("offPlayerIds", "defPlayerIds") for i in sorted(c[key] or [], key=str)]
            if len(set(ids)) != 10:
                continue
            steps = list(range(at - 55, at + 21, 5))
            actor_key = ("passerId", "ballhandlerId", "shooterId")[label]
            actor_id = str(e.get(actor_key))
            actor_slot = ids[:5].index(actor_id) if actor_id in ids[:5] else -1
            windows.append((label, e, c, ids, actor_slot, steps))
            wanted.update(steps)

    freq = collections.Counter(w[-1][10] for w in windows)
    frames: dict[int, dict[str, Any]] = {}
    with gzip.open(game_dir / f"{game}_tracking_data.jsonl.gz", "rt") as f:
        for line in f:
            row = json.loads(line)
            if row["frameIdx"] in wanted:
                frames[row["frameIdx"]] = row

    rows = []
    for label, e, c, ids, actor_slot, steps in windows:
        if freq[steps[10]] != 1:
            continue
        if any(frames.get(i, {}).get("period") != c["period"] for i in steps):
            continue
        xy = np.full((16, 11, 2), np.nan, np.float32)
        for j, i in enumerate(steps):
            fr = frames[i]
            for p in (fr.get("homePlayers") or []) + (fr.get("awayPlayers") or []) + [fr.get("ball") or {}]:
                if p.get("isDetected") != 1 or not p.get("xyz"):
                    continue
                pid = str(p.get("playerId"))
                if pid in ids or p is fr.get("ball"):
                    xy[j, 10 if p is fr.get("ball") else ids.index(pid)] = np.array(p["xyz"][:2]) * 0.3048
        valid = np.isfinite(xy).all(-1)
        if not valid[10, :10].all() or valid[:11, :10].sum(0).min() < 6 or not valid[11:, :10].any():
            continue
        xy[:, 10] = np.nan  # No direct ball observations in ACB; matches WM-03 training

        # Extract concise event detail & location in meters
        loc = None
        if label == 0:
            raw_loc = e.get("passerLoc")
            region = e.get("passerRegion") or "perimeter"
            detail = {
                "complete": e.get("complete"),
                "led_to_shot": e.get("ledToShot"),
                "turnover": e.get("turnover"),
                "distance_m": round(float(e["distance"]) * 0.3048, 2) if e.get("distance") is not None else None,
                "receiver_region": e.get("receiverRegion"),
            }
        elif label == 1:
            raw_loc = e.get("location")
            region = e.get("region") or "wing"
            detail = {
                "direction": e.get("direction"),
                "category": e.get("category"),
                "blowby": e.get("blowby"),
                "end_type": e.get("endType"),
            }
        else:
            raw_loc = e.get("location")
            region = e.get("region") or "perimeter"
            detail = {
                "three": e.get("three"),
                "shot_outcome": e.get("outcome"),
                "shot_quality": round(float(e["shotQuality"]), 3) if e.get("shotQuality") is not None else None,
                "contested": e.get("contested"),
                "catch_and_shoot": e.get("catchAndShoot"),
                "closest_def_m": round(float(e["closestDefDist"]) * 0.3048, 2) if e.get("closestDefDist") is not None else None,
            }
        if raw_loc and len(raw_loc) >= 2 and all(v is not None for v in raw_loc[:2]):
            loc = [round(float(raw_loc[0]) * 0.3048, 2), round(float(raw_loc[1]) * 0.3048, 2)]
        elif actor_slot >= 0 and np.isfinite(xy[10, actor_slot]).all():
            loc = [round(float(xy[10, actor_slot, 0]), 2), round(float(xy[10, actor_slot, 1]), 2)]
        else:
            loc = [round(float(np.nanmean(xy[10, :5, 0])), 2), round(float(np.nanmean(xy[10, :5, 1])), 2)]

        cid = str(c["id"])
        rows.append(
            {
                "id": f"{game}/{cid}/{steps[10]}",
                "label": label,
                "action": ACTIONS[label],
                "xy": xy,
                "actor_slot": actor_slot,
                "meta": {
                    "game_id": str(game),
                    "chance_id": cid,
                    "possession_id": str(c.get("possessionId", "")),
                    "period": int(c.get("period", 1)),
                    "game_clock": round(float(e.get("startGameClock") or c.get("startGameClock") or 0.0), 1),
                    "shot_clock": round(float(e.get("shotClock") or c.get("startShotClock") or 0.0), 1),
                    "off_team_id": str(c.get("offTeamId", "")),
                    "def_team_id": str(c.get("defTeamId", "")),
                    "home_score": int(c.get("homeStartScore") or 0),
                    "away_score": int(c.get("awayStartScore") or 0),
                    "pts_scored": int(c.get("ptsScored") or 0),
                    "outcome": str(c.get("outcome") or "UNKNOWN"),
                    "has_screen": cid in picks_by_chance,
                    "has_off_ball_screen": cid in offball_by_chance,
                    "region": str(region),
                    "event_location": loc,
                    "event_detail": detail,
                    "missing_history_rate": round(float((~valid[:11, :10]).mean()), 4),
                    "missing_future_rate": round(float((~valid[11:, :10]).mean()), 4),
                },
            }
        )
    return rows


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--checkpoint", type=Path, required=True)
    parser.add_argument("--run-meta", type=Path, default=None)
    parser.add_argument("--games", type=int, nargs="+", default=[179612, 184439])
    parser.add_argument("--max-per-action", type=int, default=90)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()

    device = "cuda" if torch.cuda.is_available() else "cpu"
    ckpt = torch.load(args.checkpoint, map_location="cpu", weights_only=False)
    cfg = Config(**ckpt["cfg"])
    net = World(cfg).to(device)
    net.load_state_dict(ckpt["model"])
    net.eval()

    temp = 1.0
    if args.run_meta and args.run_meta.exists():
        rm = json.loads(args.run_meta.read_text())
        temp = float(rm.get("temperature") or 1.0)

    all_rows: list[dict[str, Any]] = []
    for g in args.games:
        all_rows.extend(extract_game_windows(args.source, g))

    if not all_rows:
        raise RuntimeError("No usable windows extracted")

    # Run B_rel512 inference on all extracted windows
    x_all = torch.tensor(np.stack([r["xy"][:11] for r in all_rows]), device=device)
    logits_l, rank_l, paths_l, actor_l = [], [], [], []
    with torch.inference_mode():
        for xb in x_all.split(64):
            lo, rk, pa, ac = net(xb)
            logits_l.append(lo.cpu())
            rank_l.append(rk.cpu())
            paths_l.append(pa.cpu())
            actor_l.append(ac.cpu())

    logits = torch.cat(logits_l)
    rank = torch.cat(rank_l)
    paths = torch.cat(paths_l)  # (N, 3, 4, 5, 10, 2)
    actor = torch.cat(actor_l)

    prior = torch.tensor(TRAIN_PRIOR, dtype=torch.float32)
    raw_probs = (logits / temp).softmax(-1).numpy()
    policy_probs = (logits - prior.log()).softmax(-1).numpy()
    mode_weights = rank.softmax(-1).numpy()
    actor_probs = actor.softmax(-1).numpy()
    top_mode_idx = rank.argmax(-1)  # (N, 3)

    # Compute per-scene ADE vs constant velocity baseline
    for i, r in enumerate(all_rows):
        xy = r["xy"]
        target = xy[11:, :10]  # (5, 10, 2)
        valid = np.isfinite(target).all(-1)
        top_act = int(logits[i].argmax().item())
        best_modes = np.stack([paths[i, a, int(top_mode_idx[i, a])].numpy() for a in range(3)], axis=0)  # (3, 5, 10, 2)
        pred = best_modes[top_act]
        dist = np.linalg.norm(pred - target, axis=-1)
        obs_ade = float(dist[valid].mean()) if valid.any() else None

        anchor = xy[10:11, :10]
        vel = np.nan_to_num(xy[10:11, :10] - xy[9:10, :10])
        steps_idx = np.arange(1, 6, dtype=np.float32)[:, None, None]
        cv = anchor + vel * steps_idx
        cv_dist = np.linalg.norm(cv - target, axis=-1)
        cv_ade = float(cv_dist[valid].mean()) if valid.any() else None

        actor_ade = None
        if r["actor_slot"] >= 0:
            av = valid[:, r["actor_slot"]]
            if av.any():
                actor_ade = float(dist[av, r["actor_slot"]].mean())

        r["scores"] = [round(float(v), 4) for v in raw_probs[i]]
        r["policy_scores"] = [round(float(v), 4) for v in policy_probs[i]]
        r["mode_weights"] = [[round(float(v), 4) for v in row] for row in mode_weights[i]]
        r["actor_probs"] = [round(float(v), 4) for v in actor_probs[i]]
        r["best_paths"] = best_modes
        r["all_mode_paths"] = paths[i].numpy()
        r["meta"]["observed_ade_m"] = round(obs_ade, 3) if obs_ade is not None else None
        r["meta"]["cv_ade_m"] = round(cv_ade, 3) if cv_ade is not None else None
        r["meta"]["actor_ade_m"] = round(actor_ade, 3) if actor_ade is not None else None

    # Select a balanced set across games & actions (keep all drives up to max_per_action, stratified pass & shot)
    selected: list[dict[str, Any]] = []
    for act in ACTIONS:
        bucket = [r for r in all_rows if r["action"] == act]
        # Prefer complete future scenes + mix of screens & non-screens across both games
        bucket.sort(
            key=lambda r: (
                r["meta"]["missing_future_rate"] > 0.05,
                not r["meta"]["has_screen"],
                -r["scores"][ACTIONS.index(act)],
            )
        )
        # Interleave across games so both games are evenly represented
        by_game = collections.defaultdict(list)
        for r in bucket:
            by_game[r["meta"]["game_id"]].append(r)
        picked = []
        game_keys = sorted(by_game.keys())
        idx_map = {g: 0 for g in game_keys}
        while len(picked) < min(args.max_per_action, len(bucket)):
            progressed = False
            for g in game_keys:
                if idx_map[g] < len(by_game[g]) and len(picked) < args.max_per_action:
                    picked.append(by_game[g][idx_map[g]])
                    idx_map[g] += 1
                    progressed = True
            if not progressed:
                break
        selected.extend(picked)

    # Precompute anchor feature vectors for Top-3 similar real cases (preferring contrasting action)
    feats = []
    for r in selected:
        anc = r["xy"][10, :10].copy()  # (10, 2)
        # Rotate 180 degrees if offense attacks left so spatial similarity is orientation-invariant.
        # Negating x alone would mirror the play and swap its left and right sides.
        if anc[:5, 0].mean() < 0:
            anc *= -1
        # Sort offense and defense by y for permutation-resistant matching
        off_s = anc[:5][np.argsort(anc[:5, 1])]
        def_s = anc[5:][np.argsort(anc[5:, 1])]
        vec = np.concatenate([off_s.flatten(), def_s.flatten()])
        norm = np.linalg.norm(vec) + 1e-8
        feats.append(vec / norm)
    F_mat = np.stack(feats)
    sim_mat = F_mat @ F_mat.T

    scenes_out = []
    for i, r in enumerate(selected):
        sims = sim_mat[i].copy()
        sims[i] = -2.0
        # Prefer contrasting action first
        contrast_idx = [j for j in np.argsort(-sims) if selected[j]["action"] != r["action"] and selected[j]["meta"]["chance_id"] != r["meta"]["chance_id"]][:3]
        similar = []
        for j in contrast_idx:
            other = selected[j]
            sim_val = round(float(max(0.0, min(1.0, (sims[j] + 1.0) / 2.0))), 3)
            similar.append(
                {
                    "id": other["id"],
                    "similarity": sim_val,
                    "action": other["action"],
                    "contrast_reason": f"유사한 10명 배치에서 {r['action']} 대신 {other['action']} 선택 (경기 {other['meta']['game_id']})",
                }
            )

        scenes_out.append(
            {
                "id": r["id"],
                "action": r["action"],
                "scores": r["scores"],
                "policy_scores": r["policy_scores"],
                "actual": round_xy(r["xy"][10:16, :10]),
                "paths": round_nested(r["best_paths"]),
                "mode_weights": r["mode_weights"],
                "all_mode_paths": round_nested(r["all_mode_paths"]),
                "history": round_xy(r["xy"][:11, :10]),
                "actor_probs": r["actor_probs"],
                "actual_actor_slot": r["actor_slot"],
                "similar_ids": similar,
                "meta": r["meta"],
            }
        )

    payload = {
        "version": 1,
        "dataset_info": {
            "source": "SkillCorner Open Data ACB (2025-26) | WM-03 B_rel512",
            "is_synthetic": False,
            "model_name": "WM-03 B_rel512",
            "model_params": 13567211,
            "model_checkpoint": args.checkpoint.name,
            "split": "fold0_heldout_val",
            "games": [str(g) for g in args.games],
            "temperature": round(temp, 4),
            "benchmark": {
                "top_ade_m": 0.3296,
                "top_fde_m": 0.6443,
                "cv_ade_m": 0.4586,
                "drive_actor_ade_m": 0.6630,
                "cv_drive_actor_ade_m": 0.9227,
                "drive_ap": 0.2940,
                "drive_p10": 0.3958,
                "macro_f1": 0.5155,
                "policy_macro_f1": 0.5666,
                "actor_acc": 0.5835,
                "brier": 0.3882,
                "gpu_p95_ms": 1.88,
            },
            "caveat": "행동 분류 점수는 이벤트 0.2초 전 관측 기반 점수이며 득점 확률·승률·최선의 선택 추천으로 해석하지 않습니다.",
        },
        "scenes": scenes_out,
    }
    args.output.write_text(json.dumps(payload, allow_nan=False), encoding="utf-8")
    counts = collections.Counter(s["action"] for s in scenes_out)
    print(f"Exported {len(scenes_out)} scenes to {args.output} ({args.output.stat().st_size / 1048576:.2f} MB) | actions={dict(counts)}")


if __name__ == "__main__":
    main()
