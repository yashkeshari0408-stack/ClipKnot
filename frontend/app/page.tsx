"use client";

import { useEffect, useRef, useState } from "react";

// ── Types: mirror the backend's SearchHit schema (backend/main.py). ──
// Keeping this in sync with the API is the cross-HTTP "single source of truth".
type SearchHit = {
  score: number;
  start_s: number;
  end_s: number;
  text: string;
  video_id: string | null;
  title: string | null;
  source_url: string | null;
};

type VideoSearchGroup = {
  video_id: string;
  title: string | null;
  source_url: string | null;
  top_score: number;
  hits: SearchHit[];
};

type SearchResponse = {
  query: string;
  groups: VideoSearchGroup[];
  hits: SearchHit[];
};

type VideoMoreResponse = {
  video_id: string;
  hits: SearchHit[];
  has_more: boolean;
};

type IndexedVideo = {
  video_id: string;
  title: string | null;
  source_url: string | null;
  chunk_count: number;
};

// ── Types: mirror the backend's async-ingest schemas (backend/main.py). ──
// IngestResponse == what POST /ingest returns; JobStatusResponse == GET /jobs/{id}.
type IngestResponse = { job_id: string };

type JobStatusValue = "pending" | "processing" | "completed" | "failed";

type JobStatusResponse = {
  status: JobStatusValue;
  error: string | null;
  video_id: string | null;
};

// Frontend-only superset: "timeout" is a UI state we set when we stop polling
// after 10 minutes — the backend never sends it.
type UiJobStatus = JobStatusValue | "timeout";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";

const POLL_INTERVAL_MS = 4000; // GET /jobs cadence (spec: ~3–5s)
const POLL_TIMEOUT_MS = 10 * 60 * 1000; // give up after 10 min of elapsed time

// Status → badge styling. Record over UiJobStatus so a new status can't be forgotten.
const STATUS_STYLES: Record<UiJobStatus, string> = {
  pending: "bg-gray-200 text-gray-700",
  processing: "bg-blue-100 text-blue-800",
  completed: "bg-green-100 text-green-800",
  failed: "bg-red-100 text-red-800",
  timeout: "bg-amber-100 text-amber-800",
};

// Format seconds → mm:ss (or h:mm:ss) for display.
function formatTime(s: number): string {
  const total = Math.floor(s);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const sec = total % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${m}:${pad(sec)}`;
}

// Extract the YouTube video ID from a watch URL so we can build an embed URL.
function youtubeId(url: string | null): string | null {
  if (!url) return null;
  // handles ...watch?v=ID and youtu.be/ID
  const m = url.match(/(?:v=|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

// Highlight matching query words inside transcript snippets without HTML injection.
function highlightText(text: string, query: string) {
  const tokens = Array.from(
    new Set(query.trim().split(/\s+/).filter((t) => t.length >= 2))
  );
  if (tokens.length === 0) return text;
  const escaped = tokens.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const regex = new RegExp(`(${escaped.join("|")})`, "gi");
  const parts = text.split(regex);
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded bg-yellow-200 px-0.5 text-gray-900">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function Home() {
  const [apiReady, setApiReady] = useState(false);
  const [query, setQuery] = useState("");
  const [lastQuery, setLastQuery] = useState("");
  const [groups, setGroups] = useState<VideoSearchGroup[]>([]);
  const [hasMoreByVideo, setHasMoreByVideo] = useState<Record<string, boolean>>({});
  const [loadingMoreId, setLoadingMoreId] = useState<string | null>(null);
  const [selected, setSelected] = useState<SearchHit | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [videos, setVideos] = useState<IndexedVideo[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // ── Ingest state (mirrors the async /ingest + /jobs flow). ──
  const [ingestUrl, setIngestUrl] = useState("");
  const [ingestLanguage, setIngestLanguage] = useState<"hi" | "en">("hi");
  const [ingestSubmitting, setIngestSubmitting] = useState(false);
  const [ingestFormError, setIngestFormError] = useState<string | null>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const [jobStatus, setJobStatus] = useState<UiJobStatus | null>(null);
  const [jobError, setJobError] = useState<string | null>(null);
  const [jobVideoId, setJobVideoId] = useState<string | null>(null);
  const [elapsedS, setElapsedS] = useState(0);
  // Bumping this restarts a finished poll cycle (used by the timeout "Check again").
  const [pollNonce, setPollNonce] = useState(0);
  const pollStartRef = useRef<number | null>(null);

  // ── Behavior 1: poll /health until the backend (and its ~100s model load) is ready. ──
  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(`${API_URL}/health`);
        const data = await res.json();
        if (!cancelled && data.status === "ok") {
          setApiReady(true);
          return; // stop polling once ready
        }
      } catch {
        // backend not up yet — keep polling
      }
      if (!cancelled) setTimeout(poll, 3000);
    };
    poll();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Behavior 1b: load indexed videos list once backend is ready. ──
  const loadVideos = async () => {
    try {
      const res = await fetch(`${API_URL}/videos`);
      if (res.ok) {
        const data: IndexedVideo[] = await res.json();
        setVideos(data);
      }
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    if (apiReady) loadVideos();
  }, [apiReady]);

  // ── Behavior 2: search (grouped by video). ──
  const runSearch = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    setSearching(true);
    setError(null);
    setSelected(null);
    setLastQuery(trimmed);
    try {
      const res = await fetch(
        `${API_URL}/search?q=${encodeURIComponent(trimmed)}&max_videos=10&per_video_k=4`
      );
      if (!res.ok) throw new Error(`Search failed (${res.status})`);
      const data: SearchResponse = await res.json();
      const nextGroups = data.groups ?? [];
      setGroups(nextGroups);
      // Assume a video with a full initial page (4 hits) may have more matches.
      const moreMap: Record<string, boolean> = {};
      for (const g of nextGroups) {
        moreMap[g.video_id] = g.hits.length >= 4;
      }
      setHasMoreByVideo(moreMap);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Search error");
      setGroups([]);
    } finally {
      setSearching(false);
    }
  };

  const loadMoreForVideo = async (videoId: string, currentCount: number) => {
    if (!lastQuery) return;
    setLoadingMoreId(videoId);
    try {
      const res = await fetch(
        `${API_URL}/search/video?q=${encodeURIComponent(lastQuery)}&video_id=${encodeURIComponent(videoId)}&offset=${currentCount}&limit=4`
      );
      if (!res.ok) return;
      const data: VideoMoreResponse = await res.json();
      setGroups((prev) =>
        prev.map((g) =>
          g.video_id === videoId ? { ...g, hits: [...g.hits, ...data.hits] } : g
        )
      );
      setHasMoreByVideo((prev) => ({ ...prev, [videoId]: data.has_more }));
    } finally {
      setLoadingMoreId(null);
    }
  };

  const deleteVideo = async (videoId: string) => {
    setDeletingId(videoId);
    try {
      const res = await fetch(`${API_URL}/videos/${encodeURIComponent(videoId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setVideos((prev) => prev.filter((v) => v.video_id !== videoId));
        setGroups((prev) => prev.filter((g) => g.video_id !== videoId));
        if (selected?.video_id === videoId) setSelected(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  // ── Behavior 3: clicking a hit selects it → video panel seeks to start_s. ──
  const vid = selected ? youtubeId(selected.source_url) : null;

  // ── Behavior 4: submit an ingest job. POST /ingest returns {job_id} at once;
  //    setting jobId kicks off the polling effect below. ──
  const submitIngest = async () => {
    const url = ingestUrl.trim();
    if (!url) return;
    setIngestSubmitting(true);
    setIngestFormError(null);
    // Reset any prior job's display before starting a new one.
    setJobId(null);
    setJobStatus(null);
    setJobError(null);
    setJobVideoId(null);
    setElapsedS(0);
    try {
      const res = await fetch(`${API_URL}/ingest`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ youtube_url: url, language: ingestLanguage }),
      });
      if (!res.ok) throw new Error(`Ingest failed (${res.status})`);
      const data: IngestResponse = await res.json();
      setJobStatus("pending"); // optimistic until the first poll returns
      setJobId(data.job_id); // triggers the polling effect
    } catch (e) {
      setIngestFormError(e instanceof Error ? e.message : "Ingest error");
    } finally {
      setIngestSubmitting(false);
    }
  };

  // ── Behavior 5: poll GET /jobs/{jobId} every ~4s until terminal or 10-min timeout.
  //    Mirrors the /health recursive-setTimeout pattern with a cancelled flag so a
  //    new job (or unmount) cleanly stops the previous loop. ──
  useEffect(() => {
    if (!jobId) return;
    let cancelled = false;
    // Ref mutation (not setState) — safe in an effect body. elapsedS is reset to 0 by
    // the handlers that (re)start polling (submitIngest / "Check again"), and the 1s
    // ticker below recomputes it from this ref, so no setState is needed here.
    pollStartRef.current = Date.now();

    const poll = async () => {
      if (cancelled) return;
      const elapsed = Date.now() - (pollStartRef.current ?? Date.now());
      if (elapsed >= POLL_TIMEOUT_MS) {
        setJobStatus("timeout"); // stop polling; user can "Check again"
        return;
      }
      try {
        const res = await fetch(`${API_URL}/jobs/${jobId}`);
        if (res.ok) {
          const data: JobStatusResponse = await res.json();
          if (cancelled) return;
          setJobStatus(data.status);
          setJobError(data.error);
          setJobVideoId(data.video_id);
          if (data.status === "completed" || data.status === "failed") {
            if (data.status === "completed") loadVideos();
            return; // terminal — stop polling
          }
        }
        // transient non-OK response → fall through and keep polling
      } catch {
        // network blip — keep polling
      }
      if (!cancelled) setTimeout(poll, POLL_INTERVAL_MS);
    };

    poll();
    return () => {
      cancelled = true;
    };
  }, [jobId, pollNonce]);

  // ── Behavior 6: a 1s ticker so the elapsed clock moves smoothly between polls,
  //    giving a live "actively working, not stuck" signal. Stops at terminal states. ──
  useEffect(() => {
    if (!jobId) return;
    if (jobStatus === "completed" || jobStatus === "failed" || jobStatus === "timeout") {
      return;
    }
    const id = setInterval(() => {
      if (pollStartRef.current != null) {
        setElapsedS(Math.floor((Date.now() - pollStartRef.current) / 1000));
      }
    }, 1000);
    return () => clearInterval(id);
  }, [jobId, jobStatus, pollNonce]);

  const goToSearch = () => {
    searchInputRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    searchInputRef.current?.focus();
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <h1 className="text-2xl font-bold mb-1">ClipKnot</h1>
      <p className="text-sm text-gray-500 mb-6">
        Search broadcast transcripts — Hindi, English, or Hinglish.
      </p>

      {/* Warming-up state while the backend loads */}
      {!apiReady && (
        <div className="mb-4 rounded bg-yellow-50 px-3 py-2 text-sm text-yellow-800">
          Warming up the search engine… (the model takes a moment to load)
        </div>
      )}

      {/* Search box */} 
      <div className="flex gap-2 mb-6">
        <input
          ref={searchInputRef}
          className="flex-1 rounded border border-gray-300 px-3 py-2 disabled:bg-gray-100"
          placeholder="e.g. बीजेपी पर प्रतिबंध  /  saffron terrorism"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && runSearch()}
          disabled={!apiReady}
        />
        <button
          className="rounded bg-black px-4 py-2 text-white disabled:bg-gray-400"
          onClick={runSearch}
          disabled={!apiReady || searching}
        >
          {searching ? "…" : "Search"}
        </button>
      </div>

      {error && <p className="mb-4 text-sm text-red-600">{error}</p>}

      {/* Video panel (appears when a hit is selected) */}
      {selected && vid && (
        <div className="mb-6">
          <iframe
            className="w-full aspect-video rounded"
            src={`https://www.youtube.com/embed/${vid}?start=${Math.floor(
              selected.start_s
            )}&autoplay=1`}
            allow="autoplay; encrypted-media"
            allowFullScreen
          />
          <p className="mt-1 text-xs text-gray-500">
            Jumped to {formatTime(selected.start_s)}
          </p>
        </div>
      )}

      {/* Grouped Results by Video */}
      <div className="space-y-6">
        {groups.map((group) => (
          <div
            key={group.video_id}
            className="rounded border border-gray-200 p-4 bg-white"
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <h3 className="text-sm font-semibold text-gray-900">
                  {group.title ?? group.video_id}
                </h3>
                <span className="text-xs font-mono text-gray-400">
                  {group.video_id} · {group.hits.length}{" "}
                  {group.hits.length === 1 ? "match" : "matches"}
                </span>
              </div>
              <span className="text-xs text-gray-400 shrink-0">
                best {group.top_score.toFixed(3)}
              </span>
            </div>

            <div className="space-y-2">
              {group.hits.map((hit, i) => (
                <button
                  key={i}
                  onClick={() => setSelected(hit)}
                  className="block w-full rounded border border-gray-100 bg-gray-50 px-3 py-2 text-left hover:bg-gray-100"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono text-gray-600">
                      {formatTime(hit.start_s)}
                    </span>
                    <span className="text-xs text-gray-400">
                      score {hit.score.toFixed(3)}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-gray-800">
                    {highlightText(hit.text, lastQuery)}
                  </p>
                </button>
              ))}
            </div>

            {hasMoreByVideo[group.video_id] && (
              <button
                onClick={() => loadMoreForVideo(group.video_id, group.hits.length)}
                disabled={loadingMoreId === group.video_id}
                className="mt-3 rounded border border-gray-300 px-3 py-1 text-xs text-gray-700 hover:bg-gray-50 disabled:opacity-50"
              >
                {loadingMoreId === group.video_id ? "Loading…" : "Load more"}
              </button>
            )}
          </div>
        ))}
      </div>

      {/* ── Ingest section: add a new video to the searchable index (async). ── */}
      <section className="mt-10 border-t border-gray-200 pt-6">
        <h2 className="text-lg font-semibold mb-1">Ingest a new video</h2>
        <p className="text-sm text-gray-500 mb-4">
          Add a public YouTube video to the index. This runs asynchronously
          (download → transcribe → index) and can take several minutes.
        </p>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            className="flex-1 rounded border border-gray-300 px-3 py-2 disabled:bg-gray-100"
            placeholder="https://www.youtube.com/watch?v=…"
            value={ingestUrl}
            onChange={(e) => setIngestUrl(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submitIngest()}
            disabled={!apiReady || ingestSubmitting}
          />
          <select
            className="rounded border border-gray-300 px-3 py-2 disabled:bg-gray-100"
            value={ingestLanguage}
            onChange={(e) => setIngestLanguage(e.target.value as "hi" | "en")}
            disabled={!apiReady || ingestSubmitting}
            aria-label="Transcription language"
          >
            <option value="hi">Hindi (hi)</option>
            <option value="en">English (en)</option>
          </select>
          <button
            className="rounded bg-black px-4 py-2 text-white disabled:bg-gray-400"
            onClick={submitIngest}
            disabled={!apiReady || ingestSubmitting || !ingestUrl.trim()}
          >
            {ingestSubmitting ? "…" : "Ingest"}
          </button>
        </div>

        {ingestFormError && (
          <p className="mt-2 text-sm text-red-600">{ingestFormError}</p>
        )}

        {/* Job status card — shows the live status value, not just a spinner. */}
        {jobId && (
          <div className="mt-4 rounded border border-gray-200 bg-gray-50 p-3 text-sm">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-xs text-gray-500 truncate">
                job {jobId}
              </span>
              {jobStatus && (
                <span
                  className={`rounded px-2 py-0.5 text-xs font-medium ${STATUS_STYLES[jobStatus]}`}
                >
                  {jobStatus}
                </span>
              )}
            </div>

            {(jobStatus === "pending" || jobStatus === "processing") && (
              <p className="mt-2 text-gray-600">
                Working —{" "}
                <span className="font-mono">{formatTime(elapsedS)}</span> elapsed.
                Status refreshes every {POLL_INTERVAL_MS / 1000}s; leave this open.
              </p>
            )}

            {jobStatus === "completed" && (
              <div className="mt-2 text-green-800">
                <p>
                  ✓ Indexed
                  {jobVideoId ? (
                    <>
                      {" "}
                      as <span className="font-mono">{jobVideoId}</span>
                    </>
                  ) : null}
                  . It&apos;s searchable now.
                </p>
                <button
                  onClick={goToSearch}
                  className="mt-2 rounded bg-black px-3 py-1.5 text-xs text-white"
                >
                  Search it now
                </button>
              </div>
            )}

            {jobStatus === "failed" && (
              <p className="mt-2 text-red-700">
                ✗ Failed: {jobError ?? "unknown error"}
              </p>
            )}

            {jobStatus === "timeout" && (
              <div className="mt-2 text-amber-800">
                <p>
                  Still processing after 10 minutes — check back later. The job
                  keeps running on the server.
                </p>
                <button
                  onClick={() => {
                    setElapsedS(0);
                    setJobStatus("processing");
                    setPollNonce((n) => n + 1); // restart the poll loop
                  }}
                  className="mt-2 rounded border border-amber-300 px-3 py-1.5 text-xs"
                >
                  Check again
                </button>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ── Indexed videos management section ── */}
      {apiReady && (
        <section className="mt-10 border-t border-gray-200 pt-6">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-lg font-semibold">
              Indexed videos ({videos.length})
            </h2>
            <button
              onClick={loadVideos}
              className="rounded border border-gray-300 px-2.5 py-1 text-xs hover:bg-gray-50"
            >
              Refresh
            </button>
          </div>
          {videos.length === 0 ? (
            <p className="text-sm text-gray-500">No videos indexed yet.</p>
          ) : (
            <div className="space-y-2">
              {videos.map((v) => (
                <div
                  key={v.video_id}
                  className="flex items-center justify-between gap-3 rounded border border-gray-200 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">
                      {v.title ?? v.video_id}
                    </p>
                    <p className="text-xs font-mono text-gray-400">
                      {v.video_id} · {v.chunk_count} chunks
                    </p>
                  </div>
                  <button
                    onClick={() => deleteVideo(v.video_id)}
                    disabled={deletingId === v.video_id}
                    className="shrink-0 rounded border border-red-200 px-2.5 py-1 text-xs text-red-700 hover:bg-red-50 disabled:opacity-50"
                  >
                    {deletingId === v.video_id ? "Deleting…" : "Delete"}
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  );
}
