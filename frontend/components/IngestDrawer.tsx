"use client";

import type { FormEvent } from "react";
import { formatElapsed } from "../lib/api";
import type { IngestLanguage, JobStatus, TrackedJob } from "../types/api";

type IngestDrawerProps = {
  open: boolean;
  ready: boolean;
  ingestUrl: string;
  ingestLanguage: IngestLanguage;
  ingestError: string;
  ingestSubmitting: boolean;
  ingestBusy: boolean;
  recentJobIds: string[];
  jobs: Record<string, TrackedJob>;
  jobTimes: Record<string, number>;
  jobEndTimes: Record<string, number>;
  clock: number;
  onUrlChange: (url: string) => void;
  onLanguageChange: (language: IngestLanguage) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onTestVideo: (videoId: string) => void;
  onRecheckJob: (jobId: string) => void;
  onClose: () => void;
};

const PIPELINE_STEPS = [
  { key: "queued", label: "Queued" },
  { key: "download", label: "Downloading audio" },
  { key: "transcribe", label: "Transcribing" },
  { key: "index", label: "Indexing" },
  { key: "completed", label: "Completed" },
] as const;

function jobBadgeLabel(status: JobStatus, timedOut: boolean): string {
  if (timedOut) return "Still running (10m+)";
  return {
    pending: "Queued",
    processing: "Processing",
    completed: "Completed",
    failed: "Failed",
    quota_blocked: "Quota blocked",
  }[status];
}

function getStepState(
  stepKey: (typeof PIPELINE_STEPS)[number]["key"],
  status: JobStatus,
): "done" | "active" | "upcoming" | "stopped" {
  if (status === "completed") return "done";
  if (status === "failed" || status === "quota_blocked") {
    return stepKey === "queued" ? "done" : "stopped";
  }
  if (status === "pending") {
    return stepKey === "queued" ? "active" : "upcoming";
  }
  // Backend reports a single "processing" state for download -> transcribe -> index.
  if (stepKey === "queued") return "done";
  if (stepKey === "completed") return "upcoming";
  return "active";
}

export function IngestDrawer({
  open,
  ready,
  ingestUrl,
  ingestLanguage,
  ingestError,
  ingestSubmitting,
  ingestBusy,
  recentJobIds,
  jobs,
  jobTimes,
  jobEndTimes,
  clock,
  onUrlChange,
  onLanguageChange,
  onSubmit,
  onTestVideo,
  onRecheckJob,
  onClose,
}: IngestDrawerProps) {
  const disabled = !ready || ingestSubmitting || ingestBusy;

  return (
    <section
      className={`ingest-drawer ${open ? "is-open" : ""}`}
      id="ingest-drawer"
      aria-hidden={!open}
    >
      <div className="drawer-inner">
        <div className="drawer-heading">
          <div className="drawer-title-row">
            <p className="eyebrow">Add to archive</p>
            <button
              type="button"
              className="drawer-close"
              onClick={onClose}
              aria-label="Close ingest panel"
            >
              Close
            </button>
          </div>
          <h2>Ingest a YouTube video</h2>
          <p>
            ClipKnot processes your video in the background: downloading audio,
            transcribing speech and indexing searchable moments.
          </p>
        </div>

        <form className="ingest-form" onSubmit={onSubmit} noValidate>
          <label className="url-field">
            <span>YouTube URL</span>
            <input
              type="url"
              value={ingestUrl}
              onChange={(event) => onUrlChange(event.target.value)}
              placeholder="https://www.youtube.com/watch?v=…"
              required
              disabled={disabled}
              aria-invalid={Boolean(ingestError)}
            />
          </label>

          <label className="language-field">
            <span>Language</span>
            <select
              aria-label="Transcript language"
              value={ingestLanguage}
              onChange={(event) =>
                onLanguageChange(event.target.value as IngestLanguage)
              }
              disabled={disabled}
            >
              <option value="en">English / Auto (en)</option>
              <option value="hi">Hindi (hi)</option>
            </select>
          </label>

          <button className="submit-button" type="submit" disabled={disabled}>
            {ingestSubmitting
              ? "Queueing…"
              : ingestBusy
                ? "Processing…"
                : "Start ingest"}
          </button>

          {ingestError && (
            <p className="field-error" role="alert">
              {ingestError}
            </p>
          )}
        </form>

        {recentJobIds.length > 0 && (
          <div className="recent-jobs">
            <div className="recent-jobs-heading">
              <span>Active &amp; recent jobs</span>
              <small>Saved on this device across refreshes</small>
            </div>

            <div className="job-list">
              {recentJobIds.map((id) => {
                const job = jobs[id] ?? {
                  job_id: id,
                  status: "pending" as const,
                  video_id: null,
                  error: null,
                };
                const startedAt = jobTimes[id];
                const endAt = jobEndTimes[id] ?? clock;
                const elapsed =
                  startedAt && endAt > 0
                    ? Math.max(0, Math.floor((endAt - startedAt) / 1000))
                    : 0;
                const timedOut =
                  elapsed >= 600 &&
                  (job.status === "pending" || job.status === "processing");

                return (
                  <article
                    className={`job-card is-${timedOut ? "timeout" : job.status}`}
                    key={id}
                  >
                    <div className="job-card-top">
                      <div className="job-meta-ids">
                        <code title={id}>Job {id.slice(0, 8)}</code>
                        <span className="job-sep">·</span>
                        <code>
                          {job.video_id ? `Video ${job.video_id}` : "Resolving video ID…"}
                        </code>
                      </div>
                      <div className="job-card-badges">
                        <time>{formatElapsed(elapsed)}</time>
                        <span className="job-pill">
                          {jobBadgeLabel(job.status, timedOut)}
                        </span>
                      </div>
                    </div>

                    <ol className="pipeline-steps" aria-label="Pipeline stages">
                      {PIPELINE_STEPS.map((step) => {
                        const state = getStepState(step.key, job.status);
                        return (
                          <li key={step.key} className={`pipeline-step is-${state}`}>
                            <span className="step-indicator" aria-hidden="true" />
                            <span>{step.label}</span>
                          </li>
                        );
                      })}
                    </ol>

                    {job.status === "processing" && !timedOut && (
                      <p className="job-note">
                        Background worker is running (audio, ASR, and indexing run as one
                        tracked job).
                      </p>
                    )}

                    {job.status === "completed" && job.video_id && (
                      <div className="job-actions-bar">
                        <span>Indexed and ready to search.</span>
                        <button
                          type="button"
                          onClick={() => onTestVideo(job.video_id!)}
                        >
                          Search this video
                        </button>
                      </div>
                    )}

                    {timedOut && (
                      <div className="job-actions-bar is-warn">
                        <span>Still running after 10 minutes on the worker.</span>
                        <button type="button" onClick={() => onRecheckJob(id)}>
                          Check again
                        </button>
                      </div>
                    )}

                    {(job.status === "failed" || job.status === "quota_blocked") && (
                      <p className={`job-error-box is-${job.status}`} role="alert">
                        <strong>
                          {job.status === "quota_blocked"
                            ? "ASR quota blocked:"
                            : "Ingest failed:"}
                        </strong>{" "}
                        {job.error ||
                          (job.status === "quota_blocked"
                            ? "API quota reached — paused until quota resets."
                            : "Worker reported an unknown error.")}
                      </p>
                    )}
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
