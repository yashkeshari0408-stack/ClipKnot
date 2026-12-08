"""
Migration 001 — rename jobs.video_url -> jobs.youtube_url.

Why: the field is honestly scoped to what the pipeline actually supports today
(YouTube via yt-dlp), not general video-source ingestion (see docs/future_check.md).
The code (backend IngestRequest, worker queries, db.py SCHEMA) already uses
youtube_url; this brings the EXISTING Neon table in line.

Idempotent: only renames if video_url still exists and youtube_url doesn't, so it's
safe to run more than once (and a no-op on a freshly created table, which db.py's
updated SCHEMA already spells youtube_url).

Run (once Neon is reachable):  python -m shared.migrate_001_youtube_url
"""

from shared.db import get_connection

RENAME = """
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                WHERE table_name = 'jobs' AND column_name = 'video_url')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                        WHERE table_name = 'jobs' AND column_name = 'youtube_url')
    THEN
        ALTER TABLE jobs RENAME COLUMN video_url TO youtube_url;
    END IF;
END $$;
"""


def _columns(cur):
    cur.execute(
        "SELECT column_name FROM information_schema.columns "
        "WHERE table_name = 'jobs' ORDER BY ordinal_position;"
    )
    return [r[0] for r in cur.fetchall()]


def migrate():
    with get_connection() as conn:
        with conn.cursor() as cur:
            print("before:", _columns(cur))
            cur.execute(RENAME)
            print("after :", _columns(cur))
        conn.commit()
    print("migration 001 applied (video_url -> youtube_url).")


if __name__ == "__main__":
    migrate()
