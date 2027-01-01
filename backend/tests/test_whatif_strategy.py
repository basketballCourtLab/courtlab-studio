from __future__ import annotations

import json
from typing import get_args

import pytest
from pydantic import ValidationError

from app.config import REPO_ROOT
from app.datasets.skillcorner_acb import SKILLCORNER_PINNED_REV
from app.schemas import (
    DataSource,
    Prediction,
    PredictionPath,
    PredictionSource,
    PublicDemoAllowlist,
    Result,
)
from app.whatif_strategy import (
    GOVERNANCE_POLICY,
    MODEL_IO_CONTRACT,
    NBA_SPORTVU_SPEC,
    SKILLCORNER_ACB_SPEC,
    SUPPLEMENTARY_VIDEO_DATASETS,
    validate_match_splits,
)

FIXTURE_PATH = REPO_ROOT / "data" / "fixtures" / "demo_job_result.json"
OPENAPI_PATH = REPO_ROOT / "contracts" / "prototype_openapi.json"


def _path(**extra) -> dict:
    return {"action": "pass", "positions_m": [[[0.0, 0.0]] * 10] * 5, **extra}


def _prediction(path: dict, **extra) -> dict:
    return {
        "label": "experimental",
        "model_version": "test-v1",
        "anchor_ms": 2000,
        "step_ms": 200,
        "paths": [path],
        **extra,
    }


def _result(prediction: dict, **extra) -> dict:
    payload = json.loads(FIXTURE_PATH.read_text(encoding="utf-8"))
    payload["scenes"][0]["prediction"] = prediction
    return {**payload, **extra}


def test_legacy_payloads_remain_valid() -> None:
    Result.model_validate_json(FIXTURE_PATH.read_text(encoding="utf-8"))

    result = Result.model_validate(_result(_prediction(_path())))
    prediction = result.scenes[0].prediction
    assert prediction is not None
    assert prediction.prediction_source == "rule_based_rollout"
    assert prediction.paths[0].target_player_id is None
    assert prediction.paths[0].ball_positions_m is None


def test_new_optional_fields_round_trip() -> None:
    ball = [[1.0, 2.0], [1.5, 2.0], None, [2.5, 2.0], [3.0, 2.0]]
    payload = _result(
        _prediction(
            _path(target_player_id="player-02", ball_positions_m=ball),
            prediction_source="validated_model",
        ),
        data_source="fictional_curated_demo",
    )
    dumped = Result.model_validate(payload).model_dump(mode="json")
    prediction = dumped["scenes"][0]["prediction"]
    assert dumped["data_source"] == "fictional_curated_demo"
    assert prediction["prediction_source"] == "validated_model"
    assert prediction["paths"][0]["target_player_id"] == "player-02"
    assert prediction["paths"][0]["ball_positions_m"] == ball


@pytest.mark.parametrize(
    "extra",
    [
        {"ball_positions_m": [[0.0, 0.0]] * 4},
        {"ball_positions_m": [[0.0, 0.0]] * 6},
        {"ball_positions_m": [[15.0, 0.0]] * 5},
        {"target_player_id": "not a valid id"},
        {"unknown_field": 1},
    ],
)
def test_invalid_path_fields_are_rejected(extra: dict) -> None:
    with pytest.raises(ValidationError):
        PredictionPath.model_validate(_path(**extra))


def test_unknown_prediction_source_is_rejected() -> None:
    with pytest.raises(ValidationError):
        Prediction.model_validate(_prediction(_path(), prediction_source="guess"))


def test_public_demo_allowlist() -> None:
    payload = {
        "allow_unconfirmed_third_party_assets": False,
        "allowed_demo_ids": ["fictional-demo-01"],
        "excluded_training_sources": ["skillcorner_acb_raw", "nba_sportvu_raw"],
    }
    allowlist = PublicDemoAllowlist.model_validate(payload)
    assert allowlist.schema_version == 1
    assert allowlist.allow_unconfirmed_third_party_assets is False
    assert allowlist.notes is None

    for invalid in (
        {**payload, "allowed_demo_ids": ["../escape"]},
        {**payload, "schema_version": 2},
        {**payload, "unknown_field": True},
        {**payload, "allow_unconfirmed_third_party_assets": "false"},
        {**payload, "allow_unconfirmed_third_party_assets": 0},
        *({k: v for k, v in payload.items() if k != missing} for missing in payload),
    ):
        with pytest.raises(ValidationError):
            PublicDemoAllowlist.model_validate(invalid)


def test_skillcorner_splits_are_valid_and_complete() -> None:
    splits = SKILLCORNER_ACB_SPEC.splits
    validate_match_splits(splits.train, splits.val, splits.test)
    games = splits.train + splits.val + splits.test
    assert len(games) == len(set(games)) == SKILLCORNER_ACB_SPEC.game_count


@pytest.mark.parametrize(
    ("train", "val", "test"),
    [((1, 2), (2,), (3,)), ((1, 2), (3,), (1,)), ((1,), (2, 3), (3,))],
)
def test_overlapping_splits_are_rejected(train, val, test) -> None:
    with pytest.raises(ValueError, match="share game IDs"):
        validate_match_splits(train, val, test)


@pytest.mark.parametrize(
    ("train", "val", "test"),
    [((), (1,), (2,)), ((1,), (), (2,)), ((1,), (2,), ())],
)
def test_empty_splits_are_rejected(train, val, test) -> None:
    with pytest.raises(ValueError, match="must not be empty"):
        validate_match_splits(train, val, test)


def test_governance_invariants() -> None:
    assert SKILLCORNER_ACB_SPEC.split_unit == "match"
    assert SKILLCORNER_ACB_SPEC.repository == "SkillCorner/opendata-basketball"
    assert SKILLCORNER_ACB_SPEC.dataset_pinned_commit == SKILLCORNER_PINNED_REV
    assert SKILLCORNER_ACB_SPEC.supports_individual_player_style_modeling is False
    assert any("toReceiverId" in c for c in SKILLCORNER_ACB_SPEC.schema_caveats)

    assert NBA_SPORTVU_SPEC.internal_experiments_only is True
    assert NBA_SPORTVU_SPEC.public_redistribution_allowed is False
    assert NBA_SPORTVU_SPEC.requires_permission_and_terms_check is True

    trackid = SUPPLEMENTARY_VIDEO_DATASETS["trackid3x3"]
    assert trackid.compatible_with_5v5_world_model is False
    assert all(
        spec.substitutes_for_5v5_training is False
        for spec in SUPPLEMENTARY_VIDEO_DATASETS.values()
    )

    assert GOVERNANCE_POLICY.retraining_requires_approval is True
    assert GOVERNANCE_POLICY.public_deployment_requires_approval is True
    assert GOVERNANCE_POLICY.public_demo_requires_allowlist is True
    assert GOVERNANCE_POLICY.live_inference_or_gpu_required_for_public_demo is False


def test_model_io_frame_counts_match_durations() -> None:
    io = MODEL_IO_CONTRACT
    assert io.evaluate_observed_actions_only is True
    assert io.history_frames_5hz == io.history_seconds * 1000 / io.step_ms + 1
    assert io.horizon_frames_5hz == io.horizon_seconds * 1000 / io.step_ms


def test_openapi_contract_matches_schemas() -> None:
    spec = json.loads(OPENAPI_PATH.read_text(encoding="utf-8"))
    assert spec["openapi"] == "3.1.0"
    components = spec["components"]["schemas"]

    assert components["DataSource"]["enum"] == list(get_args(DataSource))
    source = components["Prediction"]["properties"]["prediction_source"]
    assert source["enum"] == list(get_args(PredictionSource))
    assert source["default"] == "rule_based_rollout"

    for model in (Prediction, PredictionPath):
        contract = components[model.__name__]
        generated = model.model_json_schema()
        assert contract["additionalProperties"] is False
        assert set(contract["properties"]) == set(generated["properties"])
        assert set(contract["required"]) == set(generated["required"])

    def check_refs(node) -> None:
        if isinstance(node, dict):
            ref = node.get("$ref", "")
            if ref.startswith("#/components/schemas/"):
                assert ref.rsplit("/", 1)[1] in components
            for child in node.values():
                check_refs(child)
        elif isinstance(node, list):
            for child in node:
                check_refs(child)

    check_refs(spec)
