"""Scene dataset, uploaded jobs and coach reviews."""

from __future__ import annotations

import json
import logging
import math
import os
import threading
import uuid
from collections import Counter
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from itertools import combinations
from pathlib import Path
from typing import Any

from .config import Settings
from .schemas import (
    ACTIONS,
    Action,
    Job,
    JobCreate,
    JobDetail,
    Review,
    ReviewCreate,
    SceneDetail,
    SceneFile,
    SceneInput,
    SceneSummary,
    SimilarMatch,
    SortBy,
)
from .spacing import frame_metrics

logger = logging.getLogger("courtlab")

DATA_DIR = Path(__file__).resolve().parents[2] / "data"
LOW_SAMPLE_THRESHOLD = 30
JOB_TTL = timedelta(hours=24)
MIN_OBSERVED_PER_SIDE = 3


class NotFoundError(LookupError):
    pass


class LimitReachedError(RuntimeError):
    pass


@dataclass
class SceneFilters:
    """Query parameters shared by /scenes and /stats."""

    game_id: str | None = None
    off_team_id: str | None = None
    action: Action | None = None
    period: int | None = None
    has_screen: bool | None = None
    region: str | None = None
    outcome: str | None = None
    job_id: str | None = None

    def matches(self, scene: SceneDetail) -> bool:
        if self.action is not None and scene.action != self.action:
            return False
        return all(
            getattr(scene.meta, name) == wanted
            for name in ("game_id", "off_team_id", "period", "has_screen", "region", "outcome")
            if (wanted := getattr(self, name)) is not None
        )


# --- Normalization ----------------------------------------------------------


def _mean(values: Iterable[float | None], digits: int = 3) -> float | None:
    observed = [v for v in values if v is not None]
    return round(sum(observed) / len(observed), digits) if observed else None


def _missing_rate(frames: list | None) -> float | None:
    points = [point for frame in frames or [] for point in frame]
    return round(sum(p is None for p in points) / len(points), 4) if points else None


def _fill_derived_meta(scene: SceneInput) -> None:
    """Compute missingness and ADE for files that do not carry them.

    ADE follows scripts/export_wm03_scenes.py: the highest-scoring action's path
    against the observed future. Without scores there is no top action, so no ADE.
    """
    meta, future = scene.meta, scene.actual[1:]
    if meta.missing_history_rate is None:
        meta.missing_history_rate = _missing_rate(scene.history)
    if meta.missing_future_rate is None:
        meta.missing_future_rate = _missing_rate(future)
    if not future or scene.scores is None:
        return
    predicted = scene.paths[scene.scores.index(max(scene.scores))]
    errors = [
        (slot, math.dist(p, o))
        for predicted_frame, observed_frame in zip(predicted, future)
        for slot, (p, o) in enumerate(zip(predicted_frame, observed_frame))
        if p is not None and o is not None
    ]
    if meta.observed_ade_m is None:
        meta.observed_ade_m = _mean(e for _, e in errors)
    if meta.actor_ade_m is None:
        meta.actor_ade_m = _mean(e for slot, e in errors if slot == scene.actual_actor_slot)


def build_scene(scene: SceneInput) -> SceneDetail:
    _fill_derived_meta(scene)
    fields = {name: getattr(scene, name) for name in SceneInput.model_fields}
    return SceneDetail(
        **fields,
        frame_metrics={
            "actual_metrics": [frame_metrics(f) for f in scene.actual],
            "path_metrics": {
                action: [frame_metrics(f) for f in path] for action, path in zip(ACTIONS, scene.paths)
            },
        },
    )


def anchor_metrics(scene: SceneDetail):
    return scene.frame_metrics.actual_metrics[0]


def summarize(scene: SceneDetail) -> SceneSummary:
    return SceneSummary(
        id=scene.id,
        action=scene.action,
        scores=scene.scores,
        policy_scores=scene.policy_scores,
        actor_probs=scene.actor_probs,
        actual_actor_slot=scene.actual_actor_slot,
        anchor_metrics=anchor_metrics(scene),
        meta=scene.meta,
        has_history=scene.history is not None,
        has_multi_mode=scene.all_mode_paths is not None,
    )


# --- Similarity -------------------------------------------------------------

Side = list[tuple[float, float]]


def _anchor_sides(scene: SceneDetail) -> tuple[Side, Side] | None:
    """Observed offense and defense at the anchor, attacking +x and sorted by y.

    Scenes attacking -x are rotated 180 degrees (x and y negated). Negating x alone
    would mirror the play and match a left-corner setup with a right-corner one.
    """
    offense = [p for p in scene.actual[0][:5] if p is not None]
    defense = [p for p in scene.actual[0][5:] if p is not None]
    if min(len(offense), len(defense)) < MIN_OBSERVED_PER_SIDE:
        return None
    sign = -1 if sum(p[0] for p in offense) < 0 else 1
    return tuple(sorted(((sign * x, sign * y) for x, y in side), key=lambda p: p[1]) for side in (offense, defense))


def _align(a: Side, b: Side) -> tuple[Side, Side]:
    """Drop players from the fuller side so occlusions are ignored rather than imputed."""
    if len(a) > len(b):
        b, a = _align(b, a)
        return a, b
    if len(a) == len(b):
        return a, b
    best = min(combinations(b, len(a)), key=lambda c: sum(math.dist(p, q) ** 2 for p, q in zip(a, c)))
    return a, list(best)


def anchor_similarity(a: SceneDetail, b: SceneDetail) -> float | None:
    """Anchor cosine similarity mapped to 0..1, as in scripts/export_wm03_scenes.py."""
    sides_a, sides_b = _anchor_sides(a), _anchor_sides(b)
    if sides_a is None or sides_b is None:
        return None
    pairs = [_align(sa, sb) for sa, sb in zip(sides_a, sides_b)]
    u = [v for side, _ in pairs for point in side for v in point]
    w = [v for _, side in pairs for point in side for v in point]
    cosine = sum(x * y for x, y in zip(u, w)) / (math.hypot(*u) * math.hypot(*w) + 1e-8)
    return round(max(0.0, min(1.0, (cosine + 1) / 2)), 3)


def _contrast_reason(query: SceneDetail, match: SceneDetail) -> str:
    game = f" (경기 {match.meta.game_id})" if match.meta.game_id else ""
    chosen = match.action or "미상 행동"
    if query.action is None:
        return f"유사한 배치의 사례: {chosen} 선택{game}"
    if match.action == query.action:
        return f"유사한 배치에서 동일하게 {chosen} 선택{game}"
    return f"유사한 배치에서 {query.action} 대신 {chosen} 선택{game}"


# --- Store ------------------------------------------------------------------


def _resolve_data_file() -> Path:
    if override := os.environ.get("COURTLAB_DATA_FILE"):
        return Path(override).expanduser()
    real = DATA_DIR / "acb_b_rel512_scenes.json"
    return real if real.exists() else DATA_DIR / "sample_scenes.json"


class Store:
    def __init__(
        self,
        data_file: Path | None = None,
        reviews_file: Path | None = None,
        settings: Settings | None = None,
    ) -> None:
        self.settings = settings or Settings.from_env()
        self.data_file = data_file or _resolve_data_file()
        self.reviews_file = reviews_file or Path(
            os.environ.get("COURTLAB_REVIEWS_FILE", DATA_DIR / "reviews_store.json")
        )
        parsed = SceneFile.model_validate_json(self.data_file.read_bytes())
        self.dataset_info: dict[str, Any] = parsed.dataset_info
        self.scenes = {s.id: build_scene(s) for s in parsed.scenes}
        self._lock = threading.RLock()
        self._jobs: dict[str, tuple[Job, dict[str, SceneDetail]]] = {}
        self._reviews = self._load_reviews()
        logger.info("Loaded %d scenes from %s", len(self.scenes), self.data_file)

    # Scenes

    def _pool(self, job_id: str | None) -> dict[str, SceneDetail]:
        return self.scenes if job_id is None else self._job(job_id)[1]

    def filter_scenes(self, filters: SceneFilters) -> list[SceneDetail]:
        return [s for s in self._pool(filters.job_id).values() if filters.matches(s)]

    def list_scenes(self, filters: SceneFilters, sort_by: SortBy) -> list[SceneDetail]:
        """drive_score and openness sort high to low, ade low to high; nulls always last."""
        scenes = self.filter_scenes(filters)
        if sort_by == "default":
            return scenes

        def key(scene: SceneDetail) -> tuple[bool, float]:
            if sort_by == "drive_score":
                value = -scene.scores[1] if scene.scores else None
            elif sort_by == "openness":
                openness = anchor_metrics(scene).max_openness_m
                value = -openness if openness is not None else None
            else:
                value = scene.meta.observed_ade_m
            return (value is None, value or 0.0)

        return sorted(scenes, key=key)

    def get_scene(self, scene_id: str, job_id: str | None = None) -> SceneDetail:
        """Look in the given job first, then in the base dataset."""
        if job_id is not None and (scene := self._pool(job_id).get(scene_id)):
            return scene
        if scene := self.scenes.get(scene_id):
            return scene
        raise NotFoundError(f"scene not found: {scene_id}")

    def similar(
        self, scene_id: str, job_id: str | None, top_k: int, prefer_contrast: bool
    ) -> list[SimilarMatch]:
        """Matches always come from the base dataset, never from uploaded files."""
        query = self.get_scene(scene_id, job_id)
        matches: list[SimilarMatch] = []
        if prefer_contrast and self.scenes.get(scene_id) is query:
            matches = [
                SimilarMatch(**ref.model_dump(), scene=self.scenes[ref.id])
                for ref in query.similar_ids
                if ref.id in self.scenes
            ][:top_k]
        if len(matches) == top_k:
            return matches

        used = {query.id, *(m.id for m in matches)}
        candidates = []
        for scene in self.scenes.values():
            same_chance = query.meta.chance_id is not None and scene.meta.chance_id == query.meta.chance_id
            if scene.id in used or same_chance:
                continue
            similarity = anchor_similarity(query, scene)
            if similarity is not None:
                same_action = prefer_contrast and query.action is not None and scene.action == query.action
                candidates.append((same_action, -similarity, scene))
        candidates.sort(key=lambda c: c[:2])
        for _, negative, scene in candidates[: top_k - len(matches)]:
            matches.append(
                SimilarMatch(
                    id=scene.id,
                    similarity=-negative,
                    action=scene.action,
                    contrast_reason=_contrast_reason(query, scene),
                    scene=scene,
                )
            )
        return matches

    def filter_options(self, job_id: str | None = None) -> dict[str, Any]:
        scenes = list(self._pool(job_id).values())

        def distinct(*names: str) -> list:
            return sorted({v for s in scenes for n in names if (v := getattr(s.meta, n)) is not None})

        return {
            "games": distinct("game_id"),
            "teams": distinct("off_team_id"),
            "actions": list(ACTIONS),
            "periods": distinct("period"),
            "regions": distinct("region"),
            "outcomes": distinct("outcome"),
            "total_scenes": len(scenes),
        }

    # Stats

    def stats_summary(self, filters: SceneFilters) -> dict[str, Any]:
        scenes = self.filter_scenes(filters)
        total = len(scenes)
        series = {
            "missing_history_rate": [s.meta.missing_history_rate for s in scenes],
            "missing_future_rate": [s.meta.missing_future_rate for s in scenes],
            "avg_attack_width_m": [anchor_metrics(s).attack_width_m for s in scenes],
            "avg_defense_width_m": [anchor_metrics(s).defense_width_m for s in scenes],
            "avg_max_openness_m": [anchor_metrics(s).max_openness_m for s in scenes],
            "avg_observed_ade_m": [s.meta.observed_ade_m for s in scenes],
            "avg_cv_ade_m": [s.meta.cv_ade_m for s in scenes],
        }
        by_action = []
        for action in ACTIONS:
            group = [s for s in scenes if s.action == action]
            by_action.append(
                {
                    "action": action,
                    "count": len(group),
                    "share": round(len(group) / total, 4) if total else None,
                    "avg_attack_width_m": _mean(anchor_metrics(s).attack_width_m for s in group),
                    "avg_max_openness_m": _mean(anchor_metrics(s).max_openness_m for s in group),
                    "avg_ade_m": _mean(s.meta.observed_ade_m for s in group),
                    "low_sample_warning": len(group) < LOW_SAMPLE_THRESHOLD,
                }
            )
        return {
            "total_scenes": total,
            "denominator_label": (
                "Eligible 5Hz pre-event windows (t = -2.0s..+1.0s, 10 players visible at anchor)"
                if filters.job_id is None
                else "Scenes in the uploaded CONTRACT v1 file (anchor may contain unobserved players)"
            ),
            "low_sample_warning": total < LOW_SAMPLE_THRESHOLD,
            **{name: _mean(v, 4 if name.startswith("missing") else 3) for name, v in series.items()},
            "sample_counts": {name: sum(x is not None for x in v) for name, v in series.items()},
            "unlabeled_action_count": sum(s.action is None for s in scenes),
            "by_action": by_action,
            "methodology_note": self._methodology_note(filters.job_id),
        }

    def _methodology_note(self, job_id: str | None) -> str:
        note = (
            "공간 지표는 기준 시점(t=0.0s, 이벤트 0.2초 전)의 관측 좌표로 계산한 장면별 값의 단순 평균(m)입니다. "
            "관측 공백은 0으로 대체하지 않고 제외하며, 지표별 유효 표본 수는 sample_counts에 표시합니다. "
            "ADE는 원점수 1순위 행동의 경로와 실제 관측 1초의 평균 거리(m)입니다. "
            f"N<{LOW_SAMPLE_THRESHOLD}이면 표본 부족으로 표시합니다. 관찰 통계이며 인과 효과나 득점 확률이 아닙니다."
        )
        counts = Counter(s.action for s in self._pool(job_id).values())
        if len(counts) == len(ACTIONS) and len(set(counts.values())) == 1:
            note += " 이 데이터는 행동별 동일 개수로 추출되어 행동 비율(share)은 실제 경기의 선택 빈도가 아닙니다."
        # This split label is written by scripts/export_wm03_scenes.py, whose selection order is described here.
        if job_id is None and self.dataset_info.get("split") == "fold0_heldout_val":
            note += (
                " 장면은 스크린 포함·관측 완전성·모델 점수 순으로 우선 선별되어, "
                "평균 ADE는 전체 검증 성능(benchmark)을 대표하지 않습니다."
            )
        return note

    def event_points(self, filters: SceneFilters) -> dict[str, Any]:
        scenes = self.filter_scenes(filters)
        points = []
        for s in scenes:
            location = s.meta.event_location
            if location is None and s.actual_actor_slot is not None:
                location = s.actual[0][s.actual_actor_slot]
            if location is None:
                continue
            points.append(
                {
                    "id": s.id,
                    "action": s.action,
                    "x": location[0],
                    "y": location[1],
                    "max_openness_m": anchor_metrics(s).max_openness_m,
                    **{
                        name: getattr(s.meta, name)
                        for name in ("outcome", "pts_scored", "has_screen", "game_id", "period", "game_clock")
                    },
                }
            )
        return {"total": len(points), "unlocated_count": len(scenes) - len(points), "points": points}

    # Jobs (in memory, dropped after JOB_TTL or when newer uploads need the room)

    def _purge_expired_jobs(self) -> None:
        now = datetime.now(UTC)
        for job_id in [k for k, (job, _) in self._jobs.items() if job.expires_at <= now]:
            del self._jobs[job_id]

    def _job(self, job_id: str) -> tuple[Job, dict[str, SceneDetail]]:
        with self._lock:
            self._purge_expired_jobs()
            if job_id not in self._jobs:
                raise NotFoundError(f"job not found or expired: {job_id}")
            return self._jobs[job_id]

    def create_job(self, request: JobCreate) -> Job:
        """Raises pydantic.ValidationError when the payload violates CONTRACT v1."""
        parsed = SceneFile.model_validate(request.payload)
        scenes = {s.id: build_scene(s) for s in parsed.scenes}
        now = datetime.now(UTC)
        job = Job(
            job_id=f"job_{uuid.uuid4().hex[:12]}",
            title=request.title or f"{request.source_type} {now:%Y-%m-%d %H:%M}Z",
            status="completed" if scenes else "review_pending",
            source_type=request.source_type,
            scene_count=len(scenes),
            created_at=now,
            expires_at=now + JOB_TTL,
        )
        with self._lock:
            self._purge_expired_jobs()
            while len(self._jobs) >= self.settings.max_jobs:
                del self._jobs[next(iter(self._jobs))]  # dicts keep insertion order: oldest first
            self._jobs[job.job_id] = (job, scenes)
        return job

    def list_jobs(self) -> list[Job]:
        with self._lock:
            self._purge_expired_jobs()
            return [job for job, _ in reversed(self._jobs.values())]

    def job_detail(self, job_id: str) -> JobDetail:
        job, scenes = self._job(job_id)
        return JobDetail(**job.model_dump(), scene_ids=list(scenes))

    # Reviews (persisted to a local JSON file)

    def _load_reviews(self) -> dict[str, Review]:
        if not self.reviews_file.exists():
            return {}
        try:
            reviews = [Review.model_validate(r) for r in json.loads(self.reviews_file.read_text("utf-8"))]
        except (ValueError, TypeError):
            backup = self.reviews_file.with_suffix(f".corrupt-{uuid.uuid4().hex[:8]}.json")
            self.reviews_file.replace(backup)
            logger.exception("Unreadable reviews file moved to %s", backup)
            return {}
        return {r.id: r for r in reviews}

    def _commit_reviews(self, reviews: dict[str, Review]) -> None:
        """Write to disk first so memory never holds a review that was not saved."""
        self.reviews_file.parent.mkdir(parents=True, exist_ok=True)
        temporary = self.reviews_file.with_suffix(".tmp")
        payload = [r.model_dump(mode="json") for r in reviews.values()]
        temporary.write_text(json.dumps(payload, ensure_ascii=False, indent=2), "utf-8")
        temporary.replace(self.reviews_file)
        self._reviews = reviews

    def list_reviews(self) -> list[Review]:
        with self._lock:
            return list(reversed(self._reviews.values()))

    def add_review(self, request: ReviewCreate) -> Review:
        review = Review(
            **request.model_dump(), id=f"rev_{uuid.uuid4().hex[:12]}", created_at=datetime.now(UTC)
        )
        with self._lock:
            if len(self._reviews) >= self.settings.max_reviews:
                raise LimitReachedError(
                    f"This server already stores {len(self._reviews)} notes, which is its limit. "
                    "Delete a note before saving a new one."
                )
            self._commit_reviews({**self._reviews, review.id: review})
        return review

    def delete_review(self, review_id: str) -> None:
        with self._lock:
            if review_id not in self._reviews:
                raise NotFoundError(f"review not found: {review_id}")
            self._commit_reviews({k: v for k, v in self._reviews.items() if k != review_id})

    def export_reviews(self) -> list[dict[str, Any]]:
        """CONTRACT v1 review.json entries: `id` is the scene id, extensions follow."""
        exported = []
        for review in self.list_reviews():
            data = review.model_dump(mode="json")
            review_id, scene_id = data.pop("id"), data.pop("scene_id")
            core = {"id": scene_id, "mode": data.pop("mode"), "step": data.pop("step"), "note": data.pop("note")}
            exported.append({**core, "review_id": review_id, **data})
        return exported
