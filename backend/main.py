"""
ClipKnot — Search API (Stage 1)

Synchronous search endpoint. The ONLY slow thing here is the one-time model
load at startup (~100s for bge-m3); that happens before any request is served,
so per-query latency is just embed + Qdrant lookup (~1s). No async/job-queue
needed for search — that's a Stage 2 concern for /ingest, not /search.

Run:  uvicorn backend.main:app --reload --port 8000
Note: startup takes ~100s while the model loads. Hit GET /health to know when
      it's ready (returns {"status": "loading"} until the model is in memory).
"""

import sys
import os
import json
import uuid
import shutil
import logging
from contextlib import asynccontextmanager, closing

import httpx
from fastapi import FastAPI, Query, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from qdrant_client import QdrantClient, models
from sentence_transformers import SentenceTransformer

# Make shared/ importable regardless of launch dir
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from shared import config  # noqa: E402
from shared.db import get_connection, init_db  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
logger = logging.getLogger("ClipKnot.API")


# --- Response schema -------------------------------------------------------
class SearchHit(BaseModel):
    score: float            # cosine similarity — kept for debugging; frontend may hide it
    start_s: float          # drives the video seek — keep float precision, do NOT round/int
    end_s: float
    text: str               # preview snippet
    video_id: str | None = None
    title: str | None = None
    source_url: str | None = None
    ai_reason: str | None = None


class VideoSearchGroup(BaseModel):
    video_id: str
    title: str | None = None
    source_url: str | None = None
    top_score: float
    hits: list[SearchHit]


class SearchResponse(BaseModel):
    query: str
    groups: list[VideoSearchGroup]
    hits: list[SearchHit]


class VideoMoreResponse(BaseModel):
    video_id: str
    hits: list[SearchHit]
    has_more: bool


class IndexedVideo(BaseModel):
    video_id: str
    title: str | None = None
    source_url: str | None = None
    chunk_count: int


class IngestRequest(BaseModel):
    youtube_url: str   # scoped to what the pipeline supports: YouTube via yt-dlp
    language: str = "en"   # ASR routing tag; mirrors ingest_and_convert's default


class IngestResponse(BaseModel):
    job_id: str


class JobStatusResponse(BaseModel):
    status: str                     # pending | processing | completed | failed
    error: str | None = None        # populated only on failed
    video_id: str | None = None     # populated once ingest resolves the YouTube id


# --- Lifespan: load model + connect Qdrant ONCE ----------------------------
@asynccontextmanager
async def lifespan(app: FastAPI):
    # startup
    # Ensure the jobs table exists before we serve /ingest. Cheap + idempotent, and
    # it fails fast if DATABASE_URL is wrong rather than on the first enqueue.
    logger.info("Ensuring jobs table exists (init_db)...")
    init_db()
    logger.info(f"Loading embedding model '{config.MODEL_NAME}' (this takes ~100s on first cold load)...")
    app.state.model = SentenceTransformer(config.MODEL_NAME)
    logger.info("Model loaded. Connecting to Qdrant Cloud...")
    app.state.qdrant = QdrantClient(url=config.QDRANT_URL, api_key=config.QDRANT_API_KEY, port=443)
    if app.state.qdrant.collection_exists(config.COLLECTION_NAME):
        app.state.qdrant.create_payload_index(
            collection_name=config.COLLECTION_NAME,
            field_name="video_id",
            field_schema=models.PayloadSchemaType.KEYWORD,
        )
    app.state.ready = True
    logger.info(f"Ready. Collection='{config.COLLECTION_NAME}', url='{config.QDRANT_URL}'")
    yield
    # shutdown
    logger.info("Shutting down — closing Qdrant client.")
    app.state.qdrant.close()


app = FastAPI(title="ClipKnot Search API", lifespan=lifespan)

# CORS: allow the frontend origin to call this API from the browser.
# Tighten allow_origins to your real frontend URL before deploying.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000"],  # Next.js dev default; add prod URL later
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    """Readiness probe. Startup takes ~100s; poll this until status == 'ok'."""
    ready = getattr(app.state, "ready", False)
    return {"status": "ok" if ready else "loading"}


def _point_to_hit(point) -> SearchHit:
    p = point.payload or {}
    return SearchHit(
        score=point.score,
        start_s=p.get("start_s"),
        end_s=p.get("end_s"),
        text=p.get("text", ""),
        video_id=p.get("video_id"),
        title=p.get("title"),
        source_url=p.get("source_url"),
    )


def _lexical_bonus(query: str, text: str, title: str | None) -> float:
    """Small ranking boost when query tokens appear literally in text (and tiny tiebreaker for title)."""
    tokens = [t.lower() for t in query.split() if len(t) >= 2]
    if not tokens:
        return 0.0
    text_lower = text.lower()
    text_hits = sum(1 for t in tokens if t in text_lower)
    bonus = 0.05 * (text_hits / len(tokens)) if text_hits else 0.0
    if title:
        title_lower = title.lower()
        title_hits = sum(1 for t in tokens if t in title_lower)
        bonus += 0.01 * (title_hits / len(tokens))
    return bonus


def _gemini_filter_groups(query: str, groups: list[VideoSearchGroup]) -> list[VideoSearchGroup]:
    """Use Gemini Flash to keep only clips that genuinely match the user's query."""
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key or not groups:
        return groups

    candidates = []
    index_map: list[tuple[int, int]] = []  # (group_idx, hit_idx)
    for gi, g in enumerate(groups):
        for hi, h in enumerate(g.hits):
            cid = len(candidates)
            index_map.append((gi, hi))
            candidates.append(f"[{cid}] ({g.title or g.video_id}) {h.text}")

    prompt = (
        f"User query: {query}\n\n"
        "You are filtering broadcast transcript clips for a newsroom editor.\n"
        "Return ONLY JSON: {\"keep\": [{\"id\": <int>, \"reason\": \"<short 1-line reason>\"}]}\n"
        "Keep ONLY clips that genuinely discuss or match the user's query (including Hindi/Hinglish/English).\n"
        "Drop off-topic or coincidental matches.\n\n"
        "Candidates:\n" + "\n".join(candidates)
    )
    try:
        resp = httpx.post(
            f"https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key={api_key}",
            json={
                "contents": [{"parts": [{"text": prompt}]}],
                "generationConfig": {"responseMimeType": "application/json", "temperature": 0.0},
            },
            timeout=15.0,
        )
        resp.raise_for_status()
        raw_text = resp.json()["candidates"][0]["content"]["parts"][0]["text"]
        kept_items = json.loads(raw_text).get("keep", [])
    except Exception as exc:
        logger.warning("Gemini AI filter failed (%s); returning unfiltered groups.", exc)
        return groups

    reasons_by_pos: dict[tuple[int, int], str] = {}
    for item in kept_items:
        cid = item.get("id")
        if isinstance(cid, int) and 0 <= cid < len(index_map):
            reasons_by_pos[index_map[cid]] = str(item.get("reason", "")).strip()

    filtered_groups: list[VideoSearchGroup] = []
    for gi, g in enumerate(groups):
        kept_hits = []
        for hi, h in enumerate(g.hits):
            if (gi, hi) in reasons_by_pos:
                h.ai_reason = reasons_by_pos[(gi, hi)] or None
                kept_hits.append(h)
        if kept_hits:
            filtered_groups.append(VideoSearchGroup(
                video_id=g.video_id,
                title=g.title,
                source_url=g.source_url,
                top_score=kept_hits[0].score,
                hits=kept_hits,
            ))
    return filtered_groups


@app.get("/search", response_model=SearchResponse)
def search(
    q: str = Query(..., min_length=1, description="search query (Hindi/English/Hinglish)"),
    max_videos: int = Query(config.DEFAULT_MAX_VIDEOS, ge=1, le=50),
    per_video_k: int = Query(config.DEFAULT_GROUP_SIZE, ge=1, le=20),
    min_score: float = Query(0.0, ge=0.0, le=1.0),
    ai_filter: bool = Query(False, description="Filter/rerank candidates with Gemini Flash"),
):
    if not getattr(app.state, "ready", False):
        raise HTTPException(status_code=503, detail="Model still loading, try again shortly.")

    model = app.state.model
    client = app.state.qdrant
    query_vector = model.encode(q).tolist()   # matches index.py encode exactly
    threshold = min_score if min_score > 0 else None

    groups: list[VideoSearchGroup] = []
    try:
        grouped = client.query_points_groups(
            collection_name=config.COLLECTION_NAME,
            group_by="video_id",
            query=query_vector,
            limit=max_videos,
            group_size=per_video_k,
            score_threshold=threshold,
            with_payload=True,
        )
        for g in grouped.groups:
            group_hits = [_point_to_hit(pt) for pt in g.hits]
            if not group_hits:
                continue
            group_hits.sort(
                key=lambda h: h.score + _lexical_bonus(q, h.text, h.title),
                reverse=True,
            )
            first = group_hits[0]
            groups.append(VideoSearchGroup(
                video_id=str(g.id),
                title=first.title,
                source_url=first.source_url,
                top_score=first.score,
                hits=group_hits,
            ))
    except Exception as exc:
        # Fallback if payload index is absent or grouping fails: over-fetch and group in Python.
        logger.warning("query_points_groups failed (%s); falling back to over-fetch grouping.", exc)
        response = client.query_points(
            collection_name=config.COLLECTION_NAME,
            query=query_vector,
            limit=50,
            score_threshold=threshold,
            with_payload=True,
        )
        by_video: dict[str, list[SearchHit]] = {}
        for pt in response.points:
            hit = _point_to_hit(pt)
            vid = hit.video_id or "unknown"
            bucket = by_video.setdefault(vid, [])
            if len(bucket) < per_video_k:
                bucket.append(hit)
        for vid, bucket in list(by_video.items())[:max_videos]:
            bucket.sort(
                key=lambda h: h.score + _lexical_bonus(q, h.text, h.title),
                reverse=True,
            )
            groups.append(VideoSearchGroup(
                video_id=vid,
                title=bucket[0].title,
                source_url=bucket[0].source_url,
                top_score=bucket[0].score,
                hits=bucket,
            ))

    groups.sort(
        key=lambda g: max(h.score + _lexical_bonus(q, h.text, h.title) for h in g.hits),
        reverse=True,
    )
    if ai_filter:
        groups = _gemini_filter_groups(q, groups)
    flat_hits = sorted(
        (h for g in groups for h in g.hits),
        key=lambda h: h.score,
        reverse=True,
    )
    return SearchResponse(query=q, groups=groups, hits=flat_hits)


@app.get("/search/video", response_model=VideoMoreResponse)
def search_video_more(
    q: str = Query(..., min_length=1, description="search query"),
    video_id: str = Query(..., min_length=1, description="target YouTube video_id"),
    offset: int = Query(config.DEFAULT_GROUP_SIZE, ge=0, le=500),
    limit: int = Query(config.DEFAULT_GROUP_SIZE, ge=1, le=20),
    min_score: float = Query(0.0, ge=0.0, le=1.0),
):
    """Fetch additional matching chunks for a single video (used by Load more)."""
    if not getattr(app.state, "ready", False):
        raise HTTPException(status_code=503, detail="Model still loading, try again shortly.")

    query_vector = app.state.model.encode(q).tolist()
    response = app.state.qdrant.query_points(
        collection_name=config.COLLECTION_NAME,
        query=query_vector,
        query_filter=models.Filter(
            must=[models.FieldCondition(key="video_id", match=models.MatchValue(value=video_id))]
        ),
        offset=offset,
        limit=limit + 1,  # probe +1 to report has_more accurately
        score_threshold=min_score if min_score > 0 else None,
        with_payload=True,
    )
    points = response.points
    has_more = len(points) > limit
    hits = [_point_to_hit(pt) for pt in points[:limit]]
    return VideoMoreResponse(video_id=video_id, hits=hits, has_more=has_more)


@app.get("/videos", response_model=list[IndexedVideo])
def list_videos():
    """List every video currently indexed in Qdrant with its chunk count."""
    if not getattr(app.state, "ready", False):
        raise HTTPException(status_code=503, detail="Model still loading, try again shortly.")

    client = app.state.qdrant
    if not client.collection_exists(config.COLLECTION_NAME):
        return []

    by_video: dict[str, IndexedVideo] = {}
    offset = None
    while True:
        points, offset = client.scroll(
            collection_name=config.COLLECTION_NAME,
            limit=250,
            offset=offset,
            with_payload=["video_id", "title", "source_url"],
            with_vectors=False,
        )
        for pt in points:
            p = pt.payload or {}
            vid = p.get("video_id")
            if not vid:
                continue
            entry = by_video.get(vid)
            if entry is None:
                by_video[vid] = IndexedVideo(
                    video_id=vid,
                    title=p.get("title"),
                    source_url=p.get("source_url"),
                    chunk_count=1,
                )
            else:
                entry.chunk_count += 1
        if offset is None:
            break

    return sorted(by_video.values(), key=lambda v: (v.title or v.video_id).lower())


@app.delete("/videos/{video_id}")
def delete_video(video_id: str):
    """Delete a video's vectors from Qdrant (and its local data/videos/{id} folder if present)."""
    if not getattr(app.state, "ready", False):
        raise HTTPException(status_code=503, detail="Model still loading, try again shortly.")

    client = app.state.qdrant
    if client.collection_exists(config.COLLECTION_NAME):
        client.delete(
            collection_name=config.COLLECTION_NAME,
            points_selector=models.FilterSelector(
                filter=models.Filter(
                    must=[models.FieldCondition(key="video_id", match=models.MatchValue(value=video_id))]
                )
            ),
            wait=True,
        )

    local_dir = config.video_paths(video_id)["root"]
    if os.path.isdir(local_dir):
        shutil.rmtree(local_dir, ignore_errors=True)

    return {"status": "deleted", "video_id": video_id}


# --- Async ingest (Stage 2) ------------------------------------------------
# /ingest enqueues; it does NOT run the pipeline inline (ADR-002/015). It inserts a
# pending row and returns the job id immediately; pipeline/worker.py claims and runs
# it out of band. Poll /jobs/{id} for progress. Note: unlike /search these don't need
# the embedding model, but they only become reachable after the ~100s startup load
# completes (single-process lifespan) — decoupling that is a later concern.
@app.post("/ingest", response_model=IngestResponse, status_code=202)
def ingest(req: IngestRequest):
    """Enqueue a video for async transcription+indexing. Returns the job id at once."""
    with closing(get_connection()) as conn:
        with conn:  # transaction: commit on success, rollback on error
            with conn.cursor() as cur:
                cur.execute(
                    "INSERT INTO jobs (youtube_url, language) VALUES (%s, %s) RETURNING id;",
                    (req.youtube_url, req.language),
                )
                job_id = cur.fetchone()[0]
    return IngestResponse(job_id=str(job_id))


@app.get("/jobs/{job_id}", response_model=JobStatusResponse)
def get_job(job_id: str):
    """Report a job's current status/error/video_id. 404 if the id is unknown or malformed."""
    # Validate up front so a non-UUID path param is a clean 404, not a psycopg2
    # "invalid input syntax for type uuid" 500.
    try:
        uuid.UUID(job_id)
    except ValueError:
        raise HTTPException(status_code=404, detail="job not found")

    with closing(get_connection()) as conn:
        with conn.cursor() as cur:
            cur.execute(
                "SELECT status, error, video_id FROM jobs WHERE id = %s;",
                (job_id,),
            )
            row = cur.fetchone()

    if row is None:
        raise HTTPException(status_code=404, detail="job not found")

    status, error, video_id = row
    return JobStatusResponse(status=status, error=error, video_id=video_id)