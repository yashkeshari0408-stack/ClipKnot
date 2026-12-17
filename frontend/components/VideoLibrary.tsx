"use client";

import { useState } from "react";
import { safeSourceUrl } from "../lib/api";
import type { IndexedVideo } from "../types/api";
import { ExternalIcon } from "./Icons";
import { Thumbnail } from "./Thumbnail";

type VideoLibraryProps = {
  ready: boolean;
  videos: IndexedVideo[];
  deletingId: string | null;
  libraryError: string;
  onRefresh: () => void;
  onDelete: (videoId: string) => Promise<boolean>;
  onSearchVideo: (videoId: string) => void;
  onOpenIngest: () => void;
};

export function VideoLibrary({
  ready,
  videos,
  deletingId,
  libraryError,
  onRefresh,
  onDelete,
  onSearchVideo,
  onOpenIngest,
}: VideoLibraryProps) {
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const handleConfirmDelete = async (videoId: string) => {
    const deleted = await onDelete(videoId);
    if (deleted) {
      setConfirmingId((current) => (current === videoId ? null : current));
    }
  };

  return (
    <section className="video-library" id="video-library" aria-label="Indexed Library">
      <div className="library-heading">
        <div>
          <p className="eyebrow">Media archive</p>
          <h1>Indexed Library</h1>
          <p className="library-subtitle">
            {videos.length > 0
              ? `${videos.length} ${videos.length === 1 ? "video" : "videos"} indexed and ready for cross-lingual search.`
              : "Manage ingested broadcasts and jump straight into searching any video."}
          </p>
        </div>

        <div className="library-heading-actions">
          <button
            type="button"
            className="library-refresh-btn"
            onClick={onRefresh}
            disabled={!ready}
          >
            Refresh library
          </button>
          <button
            type="button"
            className="library-ingest-btn"
            onClick={onOpenIngest}
            disabled={!ready}
          >
            + Ingest Video
          </button>
        </div>
      </div>

      {libraryError && (
        <p className="library-error" role="alert">
          {libraryError}
        </p>
      )}

      {videos.length === 0 ? (
        <div className="library-empty-card">
          <p className="eyebrow">Indexed library</p>
          <h2>Your library is empty</h2>
          <p>Ingest a YouTube video to start building your searchable archive.</p>
          <button
            type="button"
            className="submit-button"
            onClick={onOpenIngest}
            disabled={!ready}
          >
            Ingest your first video
          </button>
        </div>
      ) : (
        <div className="library-grid">
          {videos.map((video) => {
            const title = video.title ?? video.video_id;
            const isConfirming = confirmingId === video.video_id;
            const isDeleting = deletingId === video.video_id;

            return (
              <article className="library-card" key={video.video_id}>
                <div className="library-thumb-wrap">
                  <Thumbnail
                    videoId={video.video_id}
                    title={title}
                    className="library-thumb"
                  />
                  <span className="moments-badge">
                    {video.chunk_count}{" "}
                    {video.chunk_count === 1 ? "moment" : "searchable moments"}
                  </span>
                </div>

                <div className="library-card-body">
                  <div className="library-card-meta">
                    <code className="video-id-badge">{video.video_id}</code>
                  </div>

                  <h2 className="library-card-title" title={title}>
                    {title}
                  </h2>

                  {isConfirming ? (
                    <div className="inline-confirm" role="alertdialog" aria-label={`Confirm remove ${title}`}>
                      <span>Remove from archive?</span>
                      <div className="inline-confirm-actions">
                        <button
                          type="button"
                          className="confirm-cancel-btn"
                          onClick={() => setConfirmingId(null)}
                          disabled={isDeleting}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          className="confirm-delete-btn"
                          onClick={() => void handleConfirmDelete(video.video_id)}
                          disabled={isDeleting}
                        >
                          {isDeleting ? "Deleting…" : "Confirm"}
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="library-card-actions">
                      <button
                        type="button"
                        className="card-search-btn"
                        onClick={() => onSearchVideo(video.video_id)}
                      >
                        Search this video
                      </button>

                      <div className="card-secondary-actions">
                        {video.source_url && (
                          <a
                            href={safeSourceUrl(video.source_url)}
                            target="_blank"
                            rel="noreferrer"
                            className="card-link"
                          >
                            YouTube <ExternalIcon />
                          </a>
                        )}
                        <button
                          type="button"
                          className="card-remove-btn"
                          disabled={isDeleting}
                          onClick={() => setConfirmingId(video.video_id)}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
