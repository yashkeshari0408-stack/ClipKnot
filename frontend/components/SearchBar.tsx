"use client";

import { type FormEvent, type RefObject } from "react";
import type { IndexedVideo, VideoSearchGroup } from "../types/api";
import { CloseIcon, SearchIcon } from "./Icons";

export type SearchState = "idle" | "searching" | "success" | "error";

type FilterOption = {
  video_id: string;
  title: string;
};

type SearchBarProps = {
  ready: boolean;
  query: string;
  searchState: SearchState;
  searchError: string;
  videoFilter: string;
  aiFilter: boolean;
  groups: VideoSearchGroup[];
  indexedVideos: IndexedVideo[];
  samples: string[];
  inputRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (value: string) => void;
  onClearQuery: () => void;
  onVideoFilterChange: (value: string) => void;
  onAiFilterChange: (value: boolean) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onSelectSample: (sample: string) => void;
};

export function SearchBar({
  ready,
  query,
  searchState,
  searchError,
  videoFilter,
  aiFilter,
  groups,
  indexedVideos,
  samples,
  inputRef,
  onQueryChange,
  onClearQuery,
  onVideoFilterChange,
  onAiFilterChange,
  onSubmit,
  onSelectSample,
}: SearchBarProps) {
  const optionMap = new Map<string, FilterOption>();
  for (const v of indexedVideos) {
    optionMap.set(v.video_id, {
      video_id: v.video_id,
      title: v.title ?? v.video_id,
    });
  }
  for (const g of groups) {
    if (!optionMap.has(g.video_id)) {
      optionMap.set(g.video_id, {
        video_id: g.video_id,
        title: g.title ?? g.video_id,
      });
    }
  }
  const filterOptions = Array.from(optionMap.values());
  const activeFilterOption =
    videoFilter !== "all" ? optionMap.get(videoFilter) : undefined;

  return (
    <section className="search-wrapper">
      <div className="intro">
        <div>
          <p className="eyebrow">Search archive</p>
          <h1>Find anything spoken in your videos</h1>
        </div>
        <p className="intro-note">
          Search in Hindi, English or Hinglish. Find the exact spoken moment.
        </p>
      </div>

      <form className="search-section" aria-label="Transcript search" onSubmit={onSubmit}>
        <div className="search-toolbar">
          <div className="search-field">
            <SearchIcon />
            <input
              ref={inputRef}
              id="transcript-search"
              value={query}
              onChange={(event) => onQueryChange(event.target.value)}
              placeholder="e.g. saffron terrorism, अर्थव्यवस्था, infrastructure speech…"
              aria-label="Search transcripts in Hindi, English, or Hinglish"
              disabled={!ready}
            />
            {query && (
              <button
                type="button"
                className="clear-search-btn"
                onClick={onClearQuery}
                aria-label="Clear search query"
                disabled={!ready}
              >
                <CloseIcon />
              </button>
            )}
            <button
              className="search-button"
              type="submit"
              disabled={!ready || !query.trim() || searchState === "searching"}
            >
              {searchState === "searching" ? "Searching…" : "Search"}
            </button>
          </div>

          <label className="video-filter">
            <span>Scope</span>
            <select
              value={videoFilter}
              onChange={(event) => onVideoFilterChange(event.target.value)}
              disabled={!ready}
              aria-label="Filter results by video"
            >
              <option value="all">All indexed videos ({filterOptions.length})</option>
              {filterOptions.map((opt) => (
                <option key={opt.video_id} value={opt.video_id}>
                  {opt.title}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="search-subbar">
          <div className="sample-row">
            <span>Try</span>
            {samples.map((sample) => (
              <button
                type="button"
                key={sample}
                disabled={!ready}
                onClick={() => onSelectSample(sample)}
              >
                {sample}
              </button>
            ))}
          </div>

          <label className="flex items-center gap-1.5 text-xs text-gray-600 select-none cursor-pointer">
            <input
              type="checkbox"
              checked={aiFilter}
              onChange={(e) => onAiFilterChange(e.target.checked)}
              disabled={!ready}
            />
            AI Filter
          </label>

          {activeFilterOption && (
            <div className="active-filter-pill">
              <span>
                Filtered: <strong>{activeFilterOption.title}</strong>
              </span>
              <button
                type="button"
                onClick={() => onVideoFilterChange("all")}
                aria-label="Clear video filter"
              >
                <CloseIcon />
              </button>
            </div>
          )}
        </div>

        {searchError && (
          <p className="search-error" role="alert">
            {searchError}
          </p>
        )}
      </form>
    </section>
  );
}
