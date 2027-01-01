"""Dataset and What-if model strategy (Section 5) as importable metadata.

Declarative only: importing this module never downloads data, trains a model or
deploys anything, and these values are not enforced at runtime by the API.
See contracts/DATASET_AND_WHATIF_STRATEGY.md for the rationale.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Literal

from .schemas import PredictionAction, PredictionSource


@dataclass(frozen=True, kw_only=True)
class MatchSplits:
    train: tuple[int, ...]
    val: tuple[int, ...]
    test: tuple[int, ...]


@dataclass(frozen=True, kw_only=True)
class PrimaryDatasetSpec:
    repository: str
    competition: str
    season: str
    game_count: int
    source_hz: int
    event_families: tuple[str, ...]
    # Revision of `repository` itself (SkillCorner/opendata-basketball), as pinned
    # by courtlab-ai/world_model.py. Not a courtlab-ai commit.
    dataset_pinned_commit: str
    splits: MatchSplits
    split_unit: Literal["match"]
    supports_individual_player_style_modeling: bool
    distinguishes_measured_vs_extrapolated: bool
    schema_caveats: tuple[str, ...]


@dataclass(frozen=True, kw_only=True)
class InternalDatasetSpec:
    repository: str
    internal_experiments_only: bool
    public_redistribution_allowed: bool
    requires_permission_and_terms_check: bool
    source_court_ft: tuple[float, float]
    source_hz: int
    target_court_m: tuple[float, float]
    target_hz: int


@dataclass(frozen=True, kw_only=True)
class SupplementaryDatasetSpec:
    """Video evaluation data. None means the value has not been established."""

    repository: str
    purpose: str
    substitutes_for_5v5_training: bool
    license: str | None = None
    format: str | None = None
    compatible_with_5v5_world_model: bool | None = None
    verification_required: tuple[str, ...] = ()


@dataclass(frozen=True, kw_only=True)
class ModelIOContract:
    history_seconds: float
    history_frames_5hz: int  # Includes both endpoints: -2.0s..0.0s.
    horizon_seconds: float
    horizon_frames_5hz: int  # Excludes the anchor: +0.2s..+1.0s.
    step_ms: int
    actions: tuple[PredictionAction, ...]
    supports_pass_target_conditioning: bool
    supports_optional_ball_output: bool
    evaluate_observed_actions_only: bool
    baselines: tuple[Literal["constant_velocity"] | PredictionSource, ...]


@dataclass(frozen=True, kw_only=True)
class GovernancePolicy:
    retraining_requires_approval: bool
    public_deployment_requires_approval: bool
    public_demo_requires_allowlist: bool
    live_inference_or_gpu_required_for_public_demo: bool


SKILLCORNER_ACB_SPEC = PrimaryDatasetSpec(
    repository="SkillCorner/opendata-basketball",
    competition="Liga ACB",
    season="2025-26",
    game_count=10,
    source_hz=25,
    event_families=("passes", "drives", "dribbles", "shots"),
    dataset_pinned_commit="4bbed2e35e8fdd2cf083e8c8b280b3e5381a2c66",
    splits=MatchSplits(
        train=(114243, 114234, 114169, 114099, 114086, 178442),
        val=(179612, 184439),
        test=(188630, 191313),
    ),
    split_unit="match",
    supports_individual_player_style_modeling=False,
    distinguishes_measured_vs_extrapolated=True,
    schema_caveats=(
        "passes.toReceiverId can hold the intercepting defender rather than the "
        "intended receiver; do not use it as a pass-target label unchecked.",
        "Tracking mixes measured and extrapolated positions; keep the "
        "distinction through preprocessing and evaluation.",
    ),
)

NBA_SPORTVU_SPEC = InternalDatasetSpec(
    repository="linouk23/NBA-Player-Movements",
    internal_experiments_only=True,
    public_redistribution_allowed=False,
    requires_permission_and_terms_check=True,
    source_court_ft=(94.0, 50.0),
    source_hz=25,
    target_court_m=(28.0, 15.0),
    target_hz=5,
)

SUPPLEMENTARY_VIDEO_DATASETS: Mapping[str, SupplementaryDatasetSpec] = MappingProxyType(
    {
        "teamtrack": SupplementaryDatasetSpec(
            repository="AtomScott/TeamTrack",
            purpose="video_tracking_and_court_projection_evaluation",
            substitutes_for_5v5_training=False,
            verification_required=(
                "release_license",
                "synchronization",
                "team_labels",
                "ball_availability",
            ),
        ),
        "trackid3x3": SupplementaryDatasetSpec(
            repository="open-starlab/TrackID3x3",
            license="CC BY 4.0",
            purpose="player_tracking_and_identity_association",
            format="3v3",
            compatible_with_5v5_world_model=False,
            substitutes_for_5v5_training=False,
        ),
    }
)

MODEL_IO_CONTRACT = ModelIOContract(
    history_seconds=2.0,
    history_frames_5hz=11,
    horizon_seconds=1.0,
    horizon_frames_5hz=5,
    step_ms=200,
    actions=("pass", "drive", "shot"),
    supports_pass_target_conditioning=True,
    supports_optional_ball_output=True,
    evaluate_observed_actions_only=True,
    baselines=("constant_velocity", "rule_based_rollout"),
)

GOVERNANCE_POLICY = GovernancePolicy(
    retraining_requires_approval=True,
    public_deployment_requires_approval=True,
    public_demo_requires_allowlist=True,
    live_inference_or_gpu_required_for_public_demo=False,
)


def validate_match_splits(
    train: Collection[int], val: Collection[int], test: Collection[int]
) -> None:
    """Raise ValueError if a split is empty or a game appears in two splits."""
    splits = {"train": set(train), "val": set(val), "test": set(test)}
    for name, games in splits.items():
        if not games:
            raise ValueError(f"{name} split must not be empty")
    for left, right in (("train", "val"), ("train", "test"), ("val", "test")):
        overlap = splits[left] & splits[right]
        if overlap:
            raise ValueError(f"{left} and {right} share game IDs: {sorted(overlap)}")
