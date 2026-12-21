"use client";

import { useEffect, useRef, useState } from "react";
import { formatTime, getYouTubeId, hitKey, safeSourceUrl } from "../lib/api";
import { formatDuration, getRelevanceTier } from "../lib/format";
import type { SearchHit, VideoSearchGroup } from "../types/api";
import {
  ArrowLeftIcon,
  ArrowRightIcon,
  ChevronIcon,
  ExternalIcon,
} from "./Icons";
import type { SearchState } from "./SearchBar";
import { Thumbnail } from "./Thumbnail";

type ResultsWorkspaceProps = {
  searchState: SearchState;
  searchedQuery: string;
  groups: VideoSearchGroup[];
  visibleGroups: VideoSearchGroup[];
  visibleHits: SearchHit[];
  selected: SearchHit | undefined;
  embedInitialStart: number;
  hasMoreByVideo: Record<string, boolean>;
  loadingVideo: string;
  onSelectHit: (hit: SearchHit) => void;
  onLoadMore: (videoId: string, offset: number) => void;
  onClearFilter: () => void;
};

function HighlightText({ text, query }: { text: string; query: string }) {
  const terms = Array.from(
    new Set(
      query
        .trim()
        .split(/\s+/)
        .filter((term) => term.length > 1),
    ),
  );
  if (!terms.length) return <>{text}</>;
  const pattern = new RegExp(
    `(${terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`,
    "gi",
  );
  return (
    <>
      {text.split(pattern).map((part, index) =>
        terms.some((term) => part.toLocaleLowerCase() === term.toLocaleLowerCase()) ? (
          <mark key={`${part}-${index}`}>{part}</mark>
        ) : (
          part
        ),
      )}
    </>
  );
}

export function ResultsWorkspace({
  searchState,
  searchedQuery,
  groups,
  visibleGroups,
  visibleHits,
  selected,
  embedInitialStart,
  hasMoreByVideo,
  loadingVideo,
  onSelectHit,
  onLoadMore,
  onClearFilter,
}: ResultsWorkspaceProps) {
  const [collapsedByVideo, setCollapsedByVideo] = useState<Record<string, boolean>>({});
  const iframeRef = useRef<HTMLIFrameElement>(null);

  const totalHits = groups.reduce((acc, g) => acc + g.hits.length, 0);
  const visibleCount = visibleHits.length;
  const youtubeId = selected ? getYouTubeId(selected) : "";
  const selectedHitKey = selected ? hitKey(selected) : "";

  const selectedIndex = selected
    ? visibleHits.findIndex((hit) => hitKey(hit) === selectedHitKey)
    : -1;
  const prevHit = selectedIndex > 0 ? visibleHits[selectedIndex - 1] : undefined;
  const nextHit =
    selectedIndex >= 0 && selectedIndex < visibleHits.length - 1
      ? visibleHits[selectedIndex + 1]
      : undefined;

  useEffect(() => {
    if (!youtubeId || !selected) return;
    const frame = iframeRef.current?.contentWindow;
    if (!frame) return;
    const targetStart = Math.max(0, Math.floor(selected.start_s));
    frame.postMessage(
      JSON.stringify({
        event: "command",
        func: "seekTo",
        args: [targetStart, true],
      }),
      "https://www.youtube.com",
    );
    frame.postMessage(
      JSON.stringify({ event: "command", func: "playVideo", args: [] }),
      "https://www.youtube.com",
    );
  }, [youtubeId, selected]);

  const toggleGroup = (videoId: string) => {
    setCollapsedByVideo((current) => ({
      ...current,
      [videoId]: !current[videoId],
    }));
  };

  if (searchState === "idle" && totalHits === 0) {
    return (
      <section className="empty-state">
        <p className="eyebrow">Ready to search</p>
        <h2>Search across your broadcast archive</h2>
        <p>
          Type a phrase in Hindi, English, or Hinglish — ClipKnot finds the exact spoken
          window and jumps the video there.
        </p>
      </section>
    );
  }

  if (searchState === "searching" && totalHits === 0) {
    return (
      <section className="empty-state" role="status">
        <p className="eyebrow">Searching archive</p>
        <h2>Matching semantic transcript windows…</h2>
        <p>Comparing query embeddings across indexed videos.</p>
      </section>
    );
  }

  if (searchState === "success" && totalHits === 0) {
    return (
      <section className="empty-state">
        <p className="eyebrow">No results</p>
        <h2>No matching moments found</h2>
        <p>
          Try a broader phrase, alternate spelling, or a query in Hindi, English, or
          Hinglish.
        </p>
      </section>
    );
  }

  if (searchState === "error" && totalHits === 0) {
    return (
      <section className="empty-state" role="alert">
        <p className="eyebrow">Search unavailable</p>
        <h2>Could not complete search</h2>
        <p>
          Check that the backend and Qdrant collection are ready, then try your query
          again.
        </p>
      </section>
    );
  }

  return (
    <>
      <div className="workspace-header">
        <div>
          <span className="result-count">
            {visibleCount} {visibleCount === 1 ? "moment" : "moments"} across{" "}
            {visibleGroups.length}{" "}
            {visibleGroups.length === 1 ? "video" : "videos"}
          </span>
          {searchedQuery && <span className="query-label">for “{searchedQuery}”</span>}
        </div>
        <span className="sort-note">Grouped by video · Sorted by relevance</span>
      </div>

      <section className="workspace">
        <div className="results-panel" aria-label="Search results">
          {visibleGroups.map((video) => {
            const title = video.title ?? video.video_id;
            const collapsed = Boolean(collapsedByVideo[video.video_id]);
            const topTier = getRelevanceTier(video.top_score);

            return (
              <section className="video-group" key={video.video_id}>
                <div className="video-group-heading">
                  <div className="group-thumb-wrap">
                    <Thumbnail
                      videoId={video.video_id}
                      title={title}
                      className="group-thumb"
                    />
                  </div>

                  <div className="group-heading-info">
                    <h2>{title}</h2>
                    <div className="group-meta">
                      <code>{video.video_id}</code>
                      <span>
                        {video.hits.length}{" "}
                        {video.hits.length === 1 ? "matching moment" : "matching moments"}
                      </span>
                      <b>
                        {topTier.label} · {video.top_score.toFixed(2)}
                      </b>
                    </div>
                  </div>

                  <div className="group-heading-actions">
                    {video.source_url && (
                      <a
                        href={safeSourceUrl(video.source_url)}
                        target="_blank"
                        rel="noreferrer"
                        aria-label={`Open ${title} on YouTube`}
                      >
                        YouTube <ExternalIcon />
                      </a>
                    )}
                    <button
                      type="button"
                      className="group-collapse-btn"
                      onClick={() => toggleGroup(video.video_id)}
                      aria-expanded={!collapsed}
                      aria-label={collapsed ? `Expand ${title}` : `Collapse ${title}`}
                    >
                      <ChevronIcon open={!collapsed} />
                    </button>
                  </div>
                </div>

                {!collapsed && (
                  <>
                    <div className="group-moments-list">
                      {video.hits.map((hit) => {
                        const key = hitKey(hit);
                        const isSelected = selectedHitKey === key;
                        const tier = getRelevanceTier(hit.score);

                        return (
                          <button
                            className={`result-card ${isSelected ? "is-selected" : ""}`}
                            type="button"
                            key={key}
                            onClick={() => onSelectHit(hit)}
                            aria-pressed={isSelected}
                          >
                            <div className="result-topline">
                              <div className="result-time-group">
                                <time>
                                  {formatTime(hit.start_s)} – {formatTime(hit.end_s)}
                                </time>
                                <span className="clip-duration">
                                  {formatDuration(hit.start_s, hit.end_s)}
                                </span>
                              </div>
                              <span className={`similarity tone-${tier.tone}`}>
                                {tier.label} · {hit.score.toFixed(2)}
                              </span>
                            </div>

                            <p className="transcript-snippet">
                              <HighlightText text={hit.text} query={searchedQuery} />
                            </p>
                            {hit.ai_reason && (
                              <p className="mt-1 text-xs text-emerald-700">
                                AI: {hit.ai_reason}
                              </p>
                            )}

                            <div className="result-footer-row">
                              <span
                                className={
                                  isSelected ? "selected-label" : "play-moment-label"
                                }
                              >
                                {isSelected ? "Currently playing" : "Play moment →"}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    {hasMoreByVideo[video.video_id] && (
                      <div className="video-group-footer">
                        <button
                          type="button"
                          onClick={() => onLoadMore(video.video_id, video.hits.length)}
                          disabled={loadingVideo === video.video_id}
                        >
                          {loadingVideo === video.video_id
                            ? "Loading moments…"
                            : "Show more moments from this video"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </section>
            );
          })}

          {visibleGroups.length === 0 && (
            <div className="filter-empty">
              <p>No results matched inside the currently selected video.</p>
              <button type="button" onClick={onClearFilter}>
                Show matches across all videos
              </button>
            </div>
          )}
        </div>

        <aside className="detail-panel">
          {selected ? (
            <div className="detail-sticky">
              <div className="detail-heading">
                <div>
                  <p className="eyebrow">Source preview</p>
                  <h2>{selected.title ?? selected.video_id ?? "Transcript moment"}</h2>
                </div>
                <time>
                  {formatTime(selected.start_s)} – {formatTime(selected.end_s)}
                </time>
              </div>

              <div className="video-frame">
                {youtubeId ? (
                  <iframe
                    ref={iframeRef}
                    key={youtubeId}
                    src={`https://www.youtube.com/embed/${youtubeId}?start=${embedInitialStart}&autoplay=1&rel=0&enablejsapi=1`}
                    title={`Video preview: ${selected.title ?? youtubeId}`}
                    allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                    allowFullScreen
                  />
                ) : (
                  <div className="video-unavailable">Video preview unavailable</div>
                )}
              </div>

              <div className="player-nav-bar">
                <button
                  type="button"
                  className="player-nav-btn"
                  disabled={!prevHit}
                  onClick={() => prevHit && onSelectHit(prevHit)}
                >
                  <ArrowLeftIcon />
                  <span>Previous</span>
                </button>

                <span className="player-nav-count">
                  {selectedIndex >= 0
                    ? `Moment ${selectedIndex + 1} of ${visibleHits.length}`
                    : "Selected moment"}
                </span>

                <button
                  type="button"
                  className="player-nav-btn"
                  disabled={!nextHit}
                  onClick={() => nextHit && onSelectHit(nextHit)}
                >
                  <span>Next</span>
                  <ArrowRightIcon />
                </button>
              </div>

              <div className="transcript-detail">
                <div className="detail-meta">
                  <span>Full transcript moment</span>
                  <span className="playing-chip">
                    Playing {formatTime(selected.start_s)} – {formatTime(selected.end_s)}
                  </span>
                </div>
                <blockquote>{selected.text}</blockquote>
                {selected.source_url && (
                  <a
                    href={`${safeSourceUrl(selected.source_url)}${
                      selected.source_url.includes("?") ? "&" : "?"
                    }t=${Math.floor(selected.start_s)}s`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Open at timestamp on YouTube <ExternalIcon />
                  </a>
                )}
              </div>
            </div>
          ) : (
            <div className="detail-placeholder">
              Select any timestamped moment on the left to load the video at that exact
              second.
            </div>
          )}
        </aside>
      </section>
    </>
  );
}
