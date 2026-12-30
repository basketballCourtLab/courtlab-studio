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

from app.schemas import ErrorDetails, Job, Note
from app.storage import LocalStorage

PBKDF2_ITERATIONS = 120_000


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


def job_row_to_schema(row: dict[str, Any]) -> Job:
    error = (
        ErrorDetails(code=row["error_code"], message=row["error_message"] or "")
        if row.get("error_code")
        else None
    )
    return Job(
        id=row["id"],
        title=row["title"],
        state=row["state"],
        result_available=row["state"] in ("ready", "review_required"),
        created_at=row["created_at"],
        updated_at=row["updated_at"],
        error=error,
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
                        created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
    ) -> dict[str, Any]:
        now_ts = _format_ts(_utc_now())
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO jobs (
                    id, owner_id, title, state, video_key, result_key,
                    pipeline_version, duration_ms, error_code, error_message,
                    created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
