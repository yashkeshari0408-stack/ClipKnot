"""
Postgres (Neon) access for the async ingest pipeline.

Lives in shared/ for the same reason as config.py: both the backend (which enqueues
jobs and reads their status) and pipeline/worker.py (which claims and runs them) need
one connection helper, and neither should depend on the other.

Uses Neon's HTTPS SQL endpoint (https://<host>/sql over port 443) rather than
direct TCP/5432, because many campus/corporate/ISP networks block outbound port 5432.
Exposes a minimal DB-API-compatible connection/cursor wrapper (supporting %s
placeholders, fetchone/fetchall, context managers, commit/close) so callers
(backend/main.py, pipeline/worker.py, migrations) don't need any changes.
"""

import os
import re
from urllib.parse import urlparse

import httpx
from dotenv import load_dotenv

load_dotenv()

# CREATE TABLE IF NOT EXISTS so init_db() is idempotent (safe to call on every boot).
# gen_random_uuid() is built into Postgres 13+ (no pgcrypto extension needed on Neon 18).
SCHEMA = """
CREATE TABLE IF NOT EXISTS jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    youtube_url TEXT NOT NULL,
    language TEXT NOT NULL DEFAULT 'en',
    status TEXT NOT NULL DEFAULT 'pending',
    error TEXT,
    video_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
"""

_PLACEHOLDER_RE = re.compile(r"%s")


def _to_pg_placeholders(sql: str, params) -> tuple[str, list]:
    """Convert psycopg2-style %s placeholders to Postgres $1, $2, ... for Neon /sql."""
    if not params:
        return sql, []
    idx = 0

    def _replace(_match):
        nonlocal idx
        idx += 1
        return f"${idx}"

    return _PLACEHOLDER_RE.sub(_replace, sql), list(params)


class _NeonHttpCursor:
    """Minimal DB-API cursor backed by Neon's stateless HTTPS /sql endpoint."""

    def __init__(self, endpoint: str, conn_str: str):
        self._endpoint = endpoint
        self._conn_str = conn_str
        self._rows: list[tuple] = []
        self._pos = 0

    def execute(self, sql: str, params=None):
        query, bound = _to_pg_placeholders(sql, params)
        resp = httpx.post(
            self._endpoint,
            headers={
                "Neon-Connection-String": self._conn_str,
                "Content-Type": "application/json",
            },
            json={"query": query, "params": bound},
            timeout=15.0,
        )
        if resp.status_code >= 400:
            raise RuntimeError(f"Neon SQL error ({resp.status_code}): {resp.text}")
        data = resp.json()
        col_names = [f["name"] for f in data.get("fields", [])]
        self._rows = [
            tuple(row.get(col) for col in col_names)
            for row in data.get("rows", [])
        ]
        self._pos = 0

    def fetchone(self):
        if self._pos >= len(self._rows):
            return None
        row = self._rows[self._pos]
        self._pos += 1
        return row

    def fetchall(self):
        rest = self._rows[self._pos :]
        self._pos = len(self._rows)
        return rest

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()


class _NeonHttpConnection:
    """Minimal DB-API connection wrapper around Neon's HTTPS /sql endpoint."""

    def __init__(self, url: str):
        host = urlparse(url).hostname
        if not host:
            raise RuntimeError("Invalid DATABASE_URL: missing hostname.")
        self._endpoint = f"https://{host}/sql"
        self._url = url

    def cursor(self):
        return _NeonHttpCursor(self._endpoint, self._url)

    def commit(self):
        # Neon's /sql endpoint executes each request in its own committed transaction.
        pass

    def rollback(self):
        pass

    def close(self):
        pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        pass


def get_connection():
    """Open a Neon HTTPS SQL connection from DATABASE_URL."""
    url = os.getenv("DATABASE_URL")
    if not url:
        raise RuntimeError("DATABASE_URL is not set in the environment (.env).")
    return _NeonHttpConnection(url)


def init_db():
    """Create the jobs table if it doesn't exist. Idempotent."""
    with get_connection() as conn:
        with conn.cursor() as cur:
            cur.execute(SCHEMA)
        conn.commit()


if __name__ == "__main__":
    init_db()
    print("jobs table ready.")
