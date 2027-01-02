from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from app.schemas import (
    ErrorDetails,
    Job,
    Note,
    QuarterChunkSummary,
    QuarterJob,
    SceneReviewRecord,
    StageTimings,
)
from app.storage import LocalStorage

PBKDF2_ITERATIONS = 120_000

COMPLETED_CHUNK_STATES = ("ready", "review_required")

_PARTIAL_AGGREGATION_WARNING = (
    "부분 처리 또는 검토 완료 구간만 표시합니다. 전체 경기·쿼터 통계로 자동 합산하지 "
    "않으며, 실제 GPU 추론은 승인·검증 전까지 비활성 상태입니다."
)

# Added to databases created before the coach workspace existed.
_JOB_COLUMN_MIGRATIONS: tuple[tuple[str, str], ...] = (
    ("game_label", "TEXT"),
    ("team_label", "TEXT"),
    ("quarter_label", "TEXT"),
    ("analysis_coverage_pct", "REAL"),
    ("valid_10player_coverage_pct", "REAL"),
    ("review_status", "TEXT"),
    ("worker_mode", "TEXT"),
    ("is_synthetic", "INTEGER"),
    ("job_kind", "TEXT NOT NULL DEFAULT 'clip'"),
)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _format_ts(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _parse_ts(value: str) -> datetime:
    if value.endswith("Z"):
        value = value[:-1] + "+00:00"
    return datetime.fromisoformat(value).astimezone(timezone.utc)


def _hash_password(password: str, salt_hex: str | None = None) -> str:
    salt = bytes.fromhex(salt_hex) if salt_hex else secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        PBKDF2_ITERATIONS,
    )
    return f"pbkdf2_sha256${PBKDF2_ITERATIONS}${salt.hex()}${digest.hex()}"


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, iter_str, salt_hex, digest_hex = stored_hash.split("$", 3)
        if scheme != "pbkdf2_sha256":
            return False
        iterations = int(iter_str)
        salt = bytes.fromhex(salt_hex)
    except (ValueError, TypeError):
        return False
    candidate = hashlib.pbkdf2_hmac(
        "sha256",
        password.encode("utf-8"),
        salt,
        iterations,
    ).hex()
    return hmac.compare_digest(candidate, digest_hex)


def _hash_token(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _row_error(row: dict[str, Any]) -> ErrorDetails | None:
    if not row.get("error_code"):
        return None
    return ErrorDetails(code=row["error_code"], message=row["error_message"] or "")


def job_row_to_schema(row: dict[str, Any]) -> Job:
    is_synthetic = row.get("is_synthetic")
    if is_synthetic is None and (
        row.get("worker_mode") == "mock"
        or str(row.get("pipeline_version") or "").startswith(("mock", "synthetic"))
    ):
        is_synthetic = True
    return Job(
        id=row["id"],
        title=row["title"],
        state=row["state"],
        result_available=row["state"] in ("ready", "review_required"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        error=_row_error(row),
        game_label=row.get("game_label"),
        team_label=row.get("team_label"),
        quarter_label=row.get("quarter_label"),
        duration_ms=row.get("duration_ms"),
        analysis_coverage_pct=row.get("analysis_coverage_pct"),
        valid_10player_coverage_pct=row.get("valid_10player_coverage_pct"),
        review_status=row.get("review_status"),
        worker_mode=row.get("worker_mode"),
        is_synthetic=None if is_synthetic is None else bool(is_synthetic),
        job_kind=row.get("job_kind") or "clip",
    )


def note_row_to_schema(row: dict[str, Any]) -> Note:
    return Note(
        id=row["id"],
        job_id=row["job_id"],
        scene_id=row["scene_id"],
        t_ms=int(row["t_ms"]),
        text=row["text"],
        created_at=row["created_at"],
    )


def scene_review_row_to_schema(row: dict[str, Any]) -> SceneReviewRecord:
    return SceneReviewRecord(
        id=row["id"],
        job_id=row["job_id"],
        scene_id=row["scene_id"],
        revision=row["revision"],
        reviewer_id=row["reviewer_id"],
        calibration_decision=row["calibration_decision"],
        roster_decision=row["roster_decision"],
        roster_assignments=json.loads(row["roster_assignments_json"]),
        tactical_event_decisions=json.loads(row["tactical_event_decisions_json"]),
        original_candidates_preserved=True,
        comment=row["comment"],
        reviewed_at=row["reviewed_at"],
    )


def quarter_chunk_row_to_schema(row: dict[str, Any]) -> QuarterChunkSummary:
    return QuarterChunkSummary(
        chunk_index=row["chunk_index"],
        canonical_start_ms=row["canonical_start_ms"],
        canonical_end_ms=row["canonical_end_ms"],
        context_start_ms=row["context_start_ms"],
        context_end_ms=row["context_end_ms"],
        state=row["state"],
        roster_reset_reason=row["roster_reset_reason"],
        roster_review_required=bool(row["roster_review_required"]),
        processed_frames=row["processed_frames"],
        valid_10player_frames=row["valid_10player_frames"],
        retry_count=row["retry_count"],
        error=_row_error(row),
        updated_at=row["updated_at"],
    )


def quarter_job_row_to_schema(
    row: dict[str, Any], chunks: list[dict[str, Any]], *, has_video: bool
) -> QuarterJob:
    states = [chunk["state"] for chunk in chunks]
    return QuarterJob(
        id=row["id"],
        title=row["title"],
        game_label=row["game_label"],
        team_label=row["team_label"],
        quarter_label=row["quarter_label"],
        state=row["state"],
        total_bytes=row["total_bytes"],
        uploaded_bytes=row["uploaded_bytes"],
        upload_complete=bool(row["upload_complete"]),
        duration_ms=row["duration_ms"],
        chunk_duration_ms=row["chunk_duration_ms"],
        overlap_ms=row["overlap_ms"],
        chunk_count=len(chunks),
        completed_chunks=sum(state in COMPLETED_CHUNK_STATES for state in states),
        failed_chunks=states.count("failed"),
        processed_coverage_pct=row["processed_coverage_pct"],
        valid_10player_coverage_pct=row["valid_10player_coverage_pct"],
        is_synthetic=bool(row["is_synthetic"]),
        real_inference_enabled=bool(row["real_inference_enabled"]),
        pipeline_version=row["pipeline_version"],
        playback_url=f"/api/v2/quarter-jobs/{row['id']}/video" if has_video else None,
        partial_aggregation_warning=_PARTIAL_AGGREGATION_WARNING,
        timings=(
            StageTimings.model_validate_json(row["timings_json"])
            if row["timings_json"]
            else None
        ),
        error=_row_error(row),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
    )


class Database:
    def __init__(self, db_path: Path) -> None:
        self.db_path = Path(db_path)
        self._lock = threading.RLock()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn = sqlite3.connect(
            str(self.db_path),
            check_same_thread=False,
        )
        self._conn.row_factory = sqlite3.Row
        with self._lock:
            self._conn.execute("PRAGMA journal_mode=WAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def init(self) -> None:
        with self._lock:
            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS users (
                    id TEXT PRIMARY KEY,
                    email TEXT NOT NULL UNIQUE,
                    password_hash TEXT NOT NULL,
                    name TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY,
                    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    created_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON sessions(user_id);

                CREATE TABLE IF NOT EXISTS jobs (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    state TEXT NOT NULL,
                    video_key TEXT,
                    result_key TEXT,
                    pipeline_version TEXT NOT NULL,
                    duration_ms INTEGER,
                    error_code TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_jobs_owner_created
                    ON jobs(owner_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS notes (
                    id TEXT PRIMARY KEY,
                    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
                    scene_id TEXT NOT NULL,
                    t_ms INTEGER NOT NULL,
                    author_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    text TEXT NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_notes_job_created
                    ON notes(job_id, created_at ASC);

                CREATE TABLE IF NOT EXISTS scene_reviews (
                    id TEXT PRIMARY KEY,
                    job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
                    scene_id TEXT NOT NULL,
                    revision INTEGER NOT NULL,
                    reviewer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    calibration_decision TEXT NOT NULL,
                    roster_decision TEXT NOT NULL,
                    roster_assignments_json TEXT NOT NULL,
                    tactical_event_decisions_json TEXT NOT NULL,
                    comment TEXT,
                    reviewed_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_scene_reviews_job_scene
                    ON scene_reviews(job_id, scene_id, revision ASC);

                CREATE TABLE IF NOT EXISTS quarter_jobs (
                    id TEXT PRIMARY KEY,
                    owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    title TEXT NOT NULL,
                    game_label TEXT,
                    team_label TEXT,
                    quarter_label TEXT,
                    state TEXT NOT NULL,
                    video_key TEXT,
                    total_bytes INTEGER NOT NULL,
                    uploaded_bytes INTEGER NOT NULL DEFAULT 0,
                    upload_complete INTEGER NOT NULL DEFAULT 0,
                    duration_ms INTEGER,
                    chunk_duration_ms INTEGER NOT NULL DEFAULT 30000,
                    overlap_ms INTEGER NOT NULL DEFAULT 2000,
                    processed_coverage_pct REAL NOT NULL DEFAULT 0.0,
                    valid_10player_coverage_pct REAL NOT NULL DEFAULT 0.0,
                    is_synthetic INTEGER NOT NULL DEFAULT 1,
                    real_inference_enabled INTEGER NOT NULL DEFAULT 0,
                    pipeline_version TEXT NOT NULL,
                    timings_json TEXT,
                    error_code TEXT,
                    error_message TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE INDEX IF NOT EXISTS idx_quarter_jobs_owner_created
                    ON quarter_jobs(owner_id, created_at DESC);

                CREATE TABLE IF NOT EXISTS quarter_chunks (
                    id TEXT PRIMARY KEY,
                    quarter_job_id TEXT NOT NULL REFERENCES quarter_jobs(id) ON DELETE CASCADE,
                    chunk_index INTEGER NOT NULL,
                    canonical_start_ms INTEGER NOT NULL,
                    canonical_end_ms INTEGER NOT NULL,
                    context_start_ms INTEGER NOT NULL,
                    context_end_ms INTEGER NOT NULL,
                    state TEXT NOT NULL,
                    result_key TEXT,
                    roster_reset_reason TEXT,
                    roster_review_required INTEGER NOT NULL DEFAULT 1,
                    processed_frames INTEGER NOT NULL DEFAULT 0,
                    valid_10player_frames INTEGER NOT NULL DEFAULT 0,
                    retry_count INTEGER NOT NULL DEFAULT 0,
                    timings_json TEXT,
                    error_code TEXT,
                    error_message TEXT,
                    updated_at TEXT NOT NULL,
                    UNIQUE(quarter_job_id, chunk_index)
                );

                CREATE INDEX IF NOT EXISTS idx_quarter_chunks_job_idx
                    ON quarter_chunks(quarter_job_id, chunk_index ASC);
                """
            )
            existing_columns = {
                row["name"] for row in self._conn.execute("PRAGMA table_info(jobs)")
            }
            for name, definition in _JOB_COLUMN_MIGRATIONS:
                if name not in existing_columns:
                    self._conn.execute(f"ALTER TABLE jobs ADD COLUMN {name} {definition}")
            # Jobs from before these columns existed: label mock output as synthetic.
            self._conn.execute(
                """
                UPDATE jobs
                SET worker_mode = COALESCE(worker_mode, 'mock'),
                    is_synthetic = 1
                WHERE (is_synthetic IS NULL OR worker_mode IS NULL)
                  AND (pipeline_version LIKE 'mock%'
                       OR pipeline_version LIKE 'synthetic%')
                """
            )
            self._conn.commit()

    def seed_demo_data(self, storage: LocalStorage, fixture_path: Path) -> None:
        now_ts = _format_ts(_utc_now())
        demo_users = [
            ("coach-a", "coach@courtlab.local", "courtlab-demo", "김코치 (A팀)"),
            ("coach-b", "coach-b@courtlab.local", "courtlab-demo", "박코치 (B팀)"),
        ]
        with self._lock:
            for user_id, email, password, name in demo_users:
                existing = self._conn.execute(
                    "SELECT id FROM users WHERE id = ? OR email = ?",
                    (user_id, email),
                ).fetchone()
                if existing is None:
                    self._conn.execute(
                        """
                        INSERT INTO users (id, email, password_hash, name, created_at)
                        VALUES (?, ?, ?, ?, ?)
                        """,
                        (user_id, email, _hash_password(password), name, now_ts),
                    )

            existing_job = self._conn.execute(
                "SELECT id FROM jobs WHERE id = ?",
                ("demo-job-01",),
            ).fetchone()
            if existing_job is None and fixture_path.is_file():
                fixture_data = json.loads(fixture_path.read_text(encoding="utf-8"))
                result_key = storage.save_result_json("demo-job-01", fixture_data)
                demo_ts = "2026-12-30T06:00:00Z"
                self._conn.execute(
                    """
                    INSERT INTO jobs (
                        id, owner_id, title, state, video_key, result_key,
                        pipeline_version, duration_ms, error_code, error_message,
                        created_at, updated_at, worker_mode, is_synthetic,
                        analysis_coverage_pct, valid_10player_coverage_pct,
                        review_status
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        "demo-job-01",
                        "coach-a",
                        "합성 농구 예시",
                        "ready",
                        None,
                        result_key,
                        "synthetic-v1",
                        2400,
                        None,
                        None,
                        demo_ts,
                        demo_ts,
                        "mock",
                        1,
                        100.0,
                        50.0,
                        "unreviewed",
                    ),
                )
                existing_note = self._conn.execute(
                    "SELECT id FROM notes WHERE id = ?",
                    ("demo-note-01",),
                ).fetchone()
                if existing_note is None:
                    self._conn.execute(
                        """
                        INSERT INTO notes (
                            id, job_id, scene_id, t_ms, author_id, text, created_at
                        ) VALUES (?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            "demo-note-01",
                            "demo-job-01",
                            "scene-01",
                            400,
                            "coach-a",
                            "반대편 공격수의 위치와 가까운 수비수 간격을 다음 훈련에서 확인.",
                            demo_ts,
                        ),
                    )
            self._conn.commit()

    def verify_user(self, email: str, password: str) -> dict[str, Any] | None:
        normalized = email.strip().lower()
        with self._lock:
            row = self._conn.execute(
                "SELECT id, email, password_hash, name, created_at FROM users WHERE lower(email) = ?",
                (normalized,),
            ).fetchone()
        if row is None:
            return None
        if not _verify_password(password, row["password_hash"]):
            return None
        return {
            "id": row["id"],
            "email": row["email"],
            "name": row["name"],
            "created_at": row["created_at"],
        }

    def get_user_by_id(self, user_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT id, email, name, created_at FROM users WHERE id = ?",
                (user_id,),
            ).fetchone()
        return dict(row) if row is not None else None

    def create_session(self, user_id: str, ttl_hours: int) -> str:
        token = secrets.token_urlsafe(32)
        token_hash = _hash_token(token)
        now = _utc_now()
        expires = now + timedelta(hours=ttl_hours)
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO sessions (token_hash, user_id, created_at, expires_at)
                VALUES (?, ?, ?, ?)
                """,
                (token_hash, user_id, _format_ts(now), _format_ts(expires)),
            )
            self._conn.commit()
        return token

    def get_user_by_session(self, token: str) -> dict[str, Any] | None:
        if not token:
            return None
        token_hash = _hash_token(token)
        with self._lock:
            row = self._conn.execute(
                """
                SELECT u.id, u.email, u.name, u.created_at, s.expires_at
                FROM sessions s
                JOIN users u ON u.id = s.user_id
                WHERE s.token_hash = ?
                """,
                (token_hash,),
            ).fetchone()
            if row is None:
                return None
            if _parse_ts(row["expires_at"]) <= _utc_now():
                self._conn.execute(
                    "DELETE FROM sessions WHERE token_hash = ?",
                    (token_hash,),
                )
                self._conn.commit()
                return None
        return {
            "id": row["id"],
            "email": row["email"],
            "name": row["name"],
            "created_at": row["created_at"],
        }

    def delete_session(self, token: str) -> None:
        if not token:
            return
        token_hash = _hash_token(token)
        with self._lock:
            self._conn.execute(
                "DELETE FROM sessions WHERE token_hash = ?",
                (token_hash,),
            )
            self._conn.commit()

    def create_job(
        self,
        job_id: str,
        owner_id: str,
        title: str,
        video_key: str | None,
        pipeline_version: str,
        *,
        game_label: str | None = None,
        team_label: str | None = None,
        quarter_label: str | None = None,
        analysis_coverage_pct: float | None = None,
        valid_10player_coverage_pct: float | None = None,
        review_status: str | None = None,
        worker_mode: str | None = None,
        is_synthetic: bool | None = None,
    ) -> dict[str, Any]:
        now_ts = _format_ts(_utc_now())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO jobs (
                    id, owner_id, title, state, video_key, result_key,
                    pipeline_version, duration_ms, error_code, error_message,
                    created_at, updated_at, game_label, team_label, quarter_label,
                    analysis_coverage_pct, valid_10player_coverage_pct,
                    review_status, worker_mode, is_synthetic
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    job_id,
                    owner_id,
                    title,
                    "queued",
                    video_key,
                    None,
                    pipeline_version,
                    None,
                    None,
                    None,
                    now_ts,
                    now_ts,
                    game_label,
                    team_label,
                    quarter_label,
                    analysis_coverage_pct,
                    valid_10player_coverage_pct,
                    review_status,
                    worker_mode,
                    None if is_synthetic is None else int(is_synthetic),
                ),
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        return dict(row)

    def list_jobs(self, owner_id: str, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM jobs
                WHERE owner_id = ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
                """,
                (owner_id, limit),
            ).fetchall()
        return [dict(row) for row in rows]

    def get_job(self, job_id: str, owner_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM jobs WHERE id = ? AND owner_id = ?",
                (job_id, owner_id),
            ).fetchone()
        return dict(row) if row is not None else None

    def get_job_internal(self, job_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        return dict(row) if row is not None else None

    def update_job_state(
        self,
        job_id: str,
        state: str,
        *,
        result_key: str | None = None,
        duration_ms: int | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        pipeline_version: str | None = None,
        game_label: str | None = None,
        team_label: str | None = None,
        quarter_label: str | None = None,
        analysis_coverage_pct: float | None = None,
        valid_10player_coverage_pct: float | None = None,
        review_status: str | None = None,
        worker_mode: str | None = None,
        is_synthetic: bool | None = None,
    ) -> dict[str, Any] | None:
        now_ts = _format_ts(_utc_now())
        updates = ["state = ?", "updated_at = ?"]
        params: list[Any] = [state, now_ts]

        if result_key is not None:
            updates.append("result_key = ?")
            params.append(result_key)
        if duration_ms is not None:
            updates.append("duration_ms = ?")
            params.append(duration_ms)
        if error_code is not None or state != "failed":
            updates.append("error_code = ?")
            params.append(error_code if state == "failed" else None)
            updates.append("error_message = ?")
            params.append(error_message if state == "failed" else None)
        if pipeline_version is not None:
            updates.append("pipeline_version = ?")
            params.append(pipeline_version)
        optional_columns = {
            "game_label": game_label,
            "team_label": team_label,
            "quarter_label": quarter_label,
            "analysis_coverage_pct": analysis_coverage_pct,
            "valid_10player_coverage_pct": valid_10player_coverage_pct,
            "review_status": review_status,
            "worker_mode": worker_mode,
            "is_synthetic": None if is_synthetic is None else int(is_synthetic),
        }
        for column, value in optional_columns.items():
            if value is not None:
                updates.append(f"{column} = ?")
                params.append(value)

        params.append(job_id)
        with self._lock:
            self._conn.execute(
                f"UPDATE jobs SET {', '.join(updates)} WHERE id = ?",
                params,
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM jobs WHERE id = ?",
                (job_id,),
            ).fetchone()
        return dict(row) if row is not None else None

    def reset_job_for_retry(self, job_id: str) -> dict[str, Any] | None:
        """Requeue a failed job; None if it is not failed (e.g. already requeued)."""
        with self._lock:
            cursor = self._conn.execute(
                """
                UPDATE jobs
                SET state = 'queued', error_code = NULL, error_message = NULL,
                    updated_at = ?
                WHERE id = ? AND state = 'failed'
                """,
                (_format_ts(_utc_now()), job_id),
            )
            self._conn.commit()
            if cursor.rowcount == 0:
                return None
            return self.get_job_internal(job_id)

    def list_scene_reviews(self, job_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM scene_reviews
                WHERE job_id = ?
                ORDER BY scene_id ASC, revision ASC
                """,
                (job_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def create_scene_review(
        self,
        review_id: str,
        job_id: str,
        scene_id: str,
        reviewer_id: str,
        calibration_decision: str,
        roster_decision: str,
        roster_assignments: list[dict[str, Any]],
        tactical_event_decisions: list[dict[str, Any]],
        comment: str | None = None,
    ) -> dict[str, Any]:
        with self._lock:
            revision = self._conn.execute(
                """
                SELECT COALESCE(MAX(revision), 0) + 1 FROM scene_reviews
                WHERE job_id = ? AND scene_id = ?
                """,
                (job_id, scene_id),
            ).fetchone()[0]
            self._conn.execute(
                """
                INSERT INTO scene_reviews (
                    id, job_id, scene_id, revision, reviewer_id,
                    calibration_decision, roster_decision, roster_assignments_json,
                    tactical_event_decisions_json, comment, reviewed_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    review_id,
                    job_id,
                    scene_id,
                    revision,
                    reviewer_id,
                    calibration_decision,
                    roster_decision,
                    json.dumps(roster_assignments, ensure_ascii=False),
                    json.dumps(tactical_event_decisions, ensure_ascii=False),
                    comment,
                    _format_ts(_utc_now()),
                ),
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM scene_reviews WHERE id = ?",
                (review_id,),
            ).fetchone()
        return dict(row)

    def refresh_review_status(self, job_id: str, scene_ids: list[str]) -> str:
        """Recompute the job's review_status from each scene's latest review.

        Confirmed needs both decisions confirmed in every scene; "unavailable"
        keeps the job in review. Event decisions do not affect the status.
        """
        # Read and write under one lock so concurrent saves cannot leave it stale.
        with self._lock:
            latest = {
                row["scene_id"]: {row["calibration_decision"], row["roster_decision"]}
                for row in self.list_scene_reviews(job_id)
            }
            if any("rejected" in decisions for decisions in latest.values()):
                status = "rejected"
            elif all(latest.get(scene_id) == {"confirmed"} for scene_id in scene_ids):
                status = "confirmed"
            else:
                status = "in_review"
            self._conn.execute(
                "UPDATE jobs SET review_status = ?, updated_at = ? WHERE id = ?",
                (status, _format_ts(_utc_now()), job_id),
            )
            self._conn.commit()
        return status

    def list_notes(self, job_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM notes
                WHERE job_id = ?
                ORDER BY created_at ASC, rowid ASC
                """,
                (job_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def create_note(
        self,
        note_id: str,
        job_id: str,
        scene_id: str,
        t_ms: int,
        author_id: str,
        text: str,
    ) -> dict[str, Any]:
        now_ts = _format_ts(_utc_now())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO notes (
                    id, job_id, scene_id, t_ms, author_id, text, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (note_id, job_id, scene_id, t_ms, author_id, text, now_ts),
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM notes WHERE id = ?",
                (note_id,),
            ).fetchone()
        return dict(row)

    def create_quarter_job(
        self,
        quarter_job_id: str,
        owner_id: str,
        title: str,
        video_key: str,
        total_bytes: int,
        pipeline_version: str,
        *,
        chunk_duration_ms: int = 30_000,
        overlap_ms: int = 2_000,
        duration_ms: int | None = None,
        game_label: str | None = None,
        team_label: str | None = None,
        quarter_label: str | None = None,
        is_synthetic: bool = True,
        real_inference_enabled: bool = False,
    ) -> dict[str, Any]:
        now_ts = _format_ts(_utc_now())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO quarter_jobs (
                    id, owner_id, title, game_label, team_label, quarter_label,
                    state, video_key, total_bytes, duration_ms, chunk_duration_ms,
                    overlap_ms, is_synthetic, real_inference_enabled,
                    pipeline_version, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, 'uploading', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    quarter_job_id,
                    owner_id,
                    title,
                    game_label,
                    team_label,
                    quarter_label,
                    video_key,
                    total_bytes,
                    duration_ms,
                    chunk_duration_ms,
                    overlap_ms,
                    int(is_synthetic),
                    int(real_inference_enabled),
                    pipeline_version,
                    now_ts,
                    now_ts,
                ),
            )
            self._conn.commit()
            row = self._conn.execute(
                "SELECT * FROM quarter_jobs WHERE id = ?", (quarter_job_id,)
            ).fetchone()
        return dict(row)

    def list_quarter_jobs(self, owner_id: str, limit: int = 50) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM quarter_jobs
                WHERE owner_id = ?
                ORDER BY created_at DESC, rowid DESC
                LIMIT ?
                """,
                (owner_id, limit),
            ).fetchall()
        return [dict(row) for row in rows]

    def get_quarter_job(
        self, quarter_job_id: str, owner_id: str
    ) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM quarter_jobs WHERE id = ? AND owner_id = ?",
                (quarter_job_id, owner_id),
            ).fetchone()
        return dict(row) if row is not None else None

    def get_quarter_job_internal(self, quarter_job_id: str) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM quarter_jobs WHERE id = ?", (quarter_job_id,)
            ).fetchone()
        return dict(row) if row is not None else None

    def _update_quarter_job(
        self, quarter_job_id: str, values: dict[str, Any]
    ) -> dict[str, Any] | None:
        """Set columns; names come from this class, never from a request."""
        values = {**values, "updated_at": _format_ts(_utc_now())}
        assignments = ", ".join(f"{column} = ?" for column in values)
        with self._lock:
            self._conn.execute(
                f"UPDATE quarter_jobs SET {assignments} WHERE id = ?",
                (*values.values(), quarter_job_id),
            )
            self._conn.commit()
            return self.get_quarter_job_internal(quarter_job_id)

    def update_quarter_job_upload(
        self,
        quarter_job_id: str,
        uploaded_bytes: int,
        upload_complete: bool,
        *,
        duration_ms: int | None = None,
        state: str | None = None,
        timings_json: str | None = None,
    ) -> dict[str, Any] | None:
        optional = {
            "duration_ms": duration_ms,
            "state": state,
            "timings_json": timings_json,
        }
        return self._update_quarter_job(
            quarter_job_id,
            {
                "uploaded_bytes": uploaded_bytes,
                "upload_complete": int(upload_complete),
                **{key: value for key, value in optional.items() if value is not None},
            },
        )

    def sync_quarter_upload_bytes(
        self, quarter_job_id: str, expected_bytes: int, actual_bytes: int
    ) -> dict[str, Any] | None:
        """Record the stored file size unless another request already moved on."""
        with self._lock:
            self._conn.execute(
                """
                UPDATE quarter_jobs
                SET uploaded_bytes = ?, upload_complete = 0, updated_at = ?
                WHERE id = ? AND uploaded_bytes = ? AND state = 'uploading'
                """,
                (actual_bytes, _format_ts(_utc_now()), quarter_job_id, expected_bytes),
            )
            self._conn.commit()
            return self.get_quarter_job_internal(quarter_job_id)

    def update_quarter_job_progress(
        self,
        quarter_job_id: str,
        *,
        state: str,
        processed_coverage_pct: float,
        valid_10player_coverage_pct: float,
        timings_json: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> dict[str, Any] | None:
        """Save progress. Omitting the error clears any earlier one."""
        values: dict[str, Any] = {
            "state": state,
            "processed_coverage_pct": processed_coverage_pct,
            "valid_10player_coverage_pct": valid_10player_coverage_pct,
            "error_code": error_code,
            "error_message": error_message,
        }
        if timings_json is not None:
            values["timings_json"] = timings_json
        return self._update_quarter_job(quarter_job_id, values)

    def create_quarter_chunks(
        self, quarter_job_id: str, chunks: list[dict[str, Any]]
    ) -> list[dict[str, Any]]:
        """Insert planned chunks; chunks that already exist keep their progress."""
        now_ts = _format_ts(_utc_now())
        with self._lock:
            with self._conn:
                self._conn.executemany(
                    """
                    INSERT INTO quarter_chunks (
                        id, quarter_job_id, chunk_index, canonical_start_ms,
                        canonical_end_ms, context_start_ms, context_end_ms, state,
                        roster_reset_reason, roster_review_required, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?)
                    ON CONFLICT(quarter_job_id, chunk_index) DO NOTHING
                    """,
                    [
                        (
                            f"{quarter_job_id}-{chunk['chunk_index']:04d}",
                            quarter_job_id,
                            chunk["chunk_index"],
                            chunk["canonical_start_ms"],
                            chunk["canonical_end_ms"],
                            chunk["context_start_ms"],
                            chunk["context_end_ms"],
                            chunk.get("roster_reset_reason"),
                            int(chunk.get("roster_review_required", True)),
                            now_ts,
                        )
                        for chunk in chunks
                    ],
                )
            return self.list_quarter_chunks(quarter_job_id)

    def list_quarter_chunks(self, quarter_job_id: str) -> list[dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                """
                SELECT * FROM quarter_chunks
                WHERE quarter_job_id = ?
                ORDER BY chunk_index ASC
                """,
                (quarter_job_id,),
            ).fetchall()
        return [dict(row) for row in rows]

    def get_quarter_chunk(
        self, quarter_job_id: str, chunk_index: int
    ) -> dict[str, Any] | None:
        with self._lock:
            row = self._conn.execute(
                """
                SELECT * FROM quarter_chunks
                WHERE quarter_job_id = ? AND chunk_index = ?
                """,
                (quarter_job_id, chunk_index),
            ).fetchone()
        return dict(row) if row is not None else None

    def claim_quarter_chunk(
        self, quarter_job_id: str, chunk_index: int
    ) -> dict[str, Any] | None:
        """Move a queued chunk to processing; None if it is not queued."""
        with self._lock:
            cursor = self._conn.execute(
                """
                UPDATE quarter_chunks SET state = 'processing', updated_at = ?
                WHERE quarter_job_id = ? AND chunk_index = ? AND state = 'queued'
                """,
                (_format_ts(_utc_now()), quarter_job_id, chunk_index),
            )
            self._conn.commit()
            if cursor.rowcount == 0:
                return None
            return self.get_quarter_chunk(quarter_job_id, chunk_index)

    def recover_unfinished_quarter_chunks(self) -> list[tuple[str, int]]:
        """Requeue interrupted chunks and list every queued one.

        Finished and failed chunks are not touched. Jobs still uploading are left
        out because completing the upload enqueues their chunks.
        """
        with self._lock:
            self._conn.execute(
                """
                UPDATE quarter_chunks SET state = 'queued', updated_at = ?
                WHERE state = 'processing'
                """,
                (_format_ts(_utc_now()),),
            )
            self._conn.commit()
            rows = self._conn.execute(
                """
                SELECT c.quarter_job_id, c.chunk_index
                FROM quarter_chunks AS c
                JOIN quarter_jobs AS j ON j.id = c.quarter_job_id
                WHERE c.state = 'queued' AND j.state != 'uploading'
                ORDER BY j.created_at, j.rowid, c.chunk_index
                """
            ).fetchall()
        return [(row["quarter_job_id"], row["chunk_index"]) for row in rows]

    def update_quarter_chunk_state(
        self,
        quarter_job_id: str,
        chunk_index: int,
        state: str,
        *,
        result_key: str | None = None,
        processed_frames: int | None = None,
        valid_10player_frames: int | None = None,
        roster_reset_reason: str | None = None,
        roster_review_required: bool | None = None,
        timings_json: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
    ) -> dict[str, Any] | None:
        """Update a chunk. Errors are kept only in the failed state."""
        failed = state == "failed"
        values: dict[str, Any] = {
            "state": state,
            "error_code": error_code if failed else None,
            "error_message": error_message if failed else None,
            "updated_at": _format_ts(_utc_now()),
        }
        optional = {
            "result_key": result_key,
            "processed_frames": processed_frames,
            "valid_10player_frames": valid_10player_frames,
            "roster_reset_reason": roster_reset_reason,
            "roster_review_required": (
                None if roster_review_required is None else int(roster_review_required)
            ),
            "timings_json": timings_json,
        }
        values.update({k: v for k, v in optional.items() if v is not None})
        assignments = ", ".join(f"{column} = ?" for column in values)
        with self._lock:
            self._conn.execute(
                f"""
                UPDATE quarter_chunks SET {assignments}
                WHERE quarter_job_id = ? AND chunk_index = ?
                """,
                (*values.values(), quarter_job_id, chunk_index),
            )
            self._conn.commit()
            return self.get_quarter_chunk(quarter_job_id, chunk_index)

    def reset_quarter_chunk_for_retry(
        self, quarter_job_id: str, chunk_index: int
    ) -> dict[str, Any] | None:
        """Requeue a failed chunk; None if it is missing or not failed."""
        with self._lock:
            cursor = self._conn.execute(
                """
                UPDATE quarter_chunks
                SET state = 'queued', retry_count = retry_count + 1,
                    error_code = NULL, error_message = NULL, updated_at = ?
                WHERE quarter_job_id = ? AND chunk_index = ? AND state = 'failed'
                """,
                (_format_ts(_utc_now()), quarter_job_id, chunk_index),
            )
            self._conn.commit()
            if cursor.rowcount == 0:
                return None
            return self.get_quarter_chunk(quarter_job_id, chunk_index)
