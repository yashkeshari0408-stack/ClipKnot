import type {
  HealthResponse,
  IndexedVideo,
  IngestLanguage,
  IngestResponse,
  JobStatusResponse,
  SearchHit,
  SearchResponse,
  VideoMoreResponse,
} from "../types/api";

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(
  /\/+$/,
  "",
);

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    let detail = `Request failed (${response.status})`;
    try {
      const body = (await response.json()) as { detail?: string; error?: string };
      detail = body.detail ?? body.error ?? detail;
    } catch {
      // Keep status-based message when the backend does not return JSON.
    }
    throw new Error(detail);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

export function getHealth(signal?: AbortSignal) {
  return request<HealthResponse>("/health", { signal });
}

export function ingestVideo(youtubeUrl: string, language: IngestLanguage) {
  return request<IngestResponse>("/ingest", {
    method: "POST",
    body: JSON.stringify({ youtube_url: youtubeUrl, language }),
  });
}

export function getJob(jobId: string, signal?: AbortSignal) {
  return request<JobStatusResponse>(`/jobs/${encodeURIComponent(jobId)}`, { signal });
}

export function searchTranscripts(
  query: string,
  maxVideos = 10,
  perVideoK = 4,
  aiFilter = false,
  signal?: AbortSignal,
) {
  const params = new URLSearchParams({
    q: query,
    max_videos: String(maxVideos),
    per_video_k: String(perVideoK),
    ai_filter: String(aiFilter),
  });
  return request<SearchResponse>(`/search?${params}`, { signal });
}

export function searchVideo(
  videoId: string,
  query: string,
  offset: number,
  limit = 4,
) {
  const params = new URLSearchParams({
    video_id: videoId,
    q: query,
    offset: String(offset),
    limit: String(limit),
  });
  return request<VideoMoreResponse>(`/search/video?${params}`);
}

export function getVideos(signal?: AbortSignal) {
  return request<IndexedVideo[]>("/videos", { signal });
}

export function deleteVideo(videoId: string) {
  return request<{ status: string; video_id: string }>(
    `/videos/${encodeURIComponent(videoId)}`,
    { method: "DELETE" },
  );
}

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const sec = safe % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(sec)}` : `${pad(m)}:${pad(sec)}`;
}

export function formatElapsed(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const sec = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(sec).padStart(2, "0")}`;
}

export function isYouTubeUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    const host = url.hostname.replace(/^www\./, "");
    if (host === "youtu.be") {
      return /^[\w-]{11}$/.test(url.pathname.slice(1));
    }
    if (host === "youtube.com" || host === "m.youtube.com") {
      const v = url.searchParams.get("v");
      if (v && /^[\w-]{11}$/.test(v)) return true;
      const shorts = url.pathname.match(/^\/shorts\/([\w-]{11})/);
      return Boolean(shorts);
    }
    return false;
  } catch {
    return false;
  }
}

export function getYouTubeId(hit: Pick<SearchHit, "video_id" | "source_url">): string {
  if (hit.video_id && /^[\w-]{6,20}$/.test(hit.video_id)) return hit.video_id;
  if (!hit.source_url) return "";
  try {
    const url = new URL(hit.source_url);
    if (url.hostname.includes("youtu.be")) return url.pathname.slice(1);
    const v = url.searchParams.get("v");
    if (v) return v;
    const shorts = url.pathname.match(/^\/shorts\/([\w-]{11})/);
    return shorts ? shorts[1] : "";
  } catch {
    return "";
  }
}

export function safeSourceUrl(value: string | null | undefined): string {
  if (!value) return "#";
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : "#";
  } catch {
    return "#";
  }
}

export function hitKey(hit: Pick<SearchHit, "video_id" | "start_s" | "end_s">): string {
  return `${hit.video_id ?? "unknown"}:${hit.start_s}:${hit.end_s}`;
}
