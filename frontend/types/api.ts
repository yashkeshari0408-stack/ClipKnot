/**
 * API contract types mirroring backend/main.py Pydantic schemas (ADR-014).
 */

export type HealthResponse = {
  status: "loading" | "ok";
};

export type IngestLanguage = "en" | "hi";

export type IngestRequest = {
  youtube_url: string;
  language: IngestLanguage;
};

export type IngestResponse = {
  job_id: string;
};

export type JobStatus =
  | "pending"
  | "processing"
  | "completed"
  | "failed"
  | "quota_blocked";

/** Exact response returned by GET /jobs/{job_id}. */
export type JobStatusResponse = {
  status: JobStatus;
  error: string | null;
  video_id: string | null;
};

/** Client-side job record pairing job_id with the latest status payload. */
export type TrackedJob = JobStatusResponse & {
  job_id: string;
};

export type SearchHit = {
  score: number;
  start_s: number;
  end_s: number;
  text: string;
  video_id: string | null;
  title: string | null;
  source_url: string | null;
  ai_reason?: string | null;
};

export type VideoSearchGroup = {
  video_id: string;
  title: string | null;
  source_url: string | null;
  top_score: number;
  hits: SearchHit[];
};

export type SearchResponse = {
  query: string;
  groups: VideoSearchGroup[];
  hits: SearchHit[];
};

export type VideoMoreResponse = {
  video_id: string;
  hits: SearchHit[];
  has_more: boolean;
};

export type IndexedVideo = {
  video_id: string;
  title: string | null;
  source_url: string | null;
  chunk_count: number;
};
