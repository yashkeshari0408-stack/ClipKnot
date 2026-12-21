"use client";

import {
  type FormEvent,
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Header, type HealthState, type WorkspaceView } from "../components/Header";
import { IngestDrawer } from "../components/IngestDrawer";
import { ResultsWorkspace } from "../components/ResultsWorkspace";
import { SearchBar, type SearchState } from "../components/SearchBar";
import { VideoLibrary } from "../components/VideoLibrary";
import {
  deleteVideo,
  getHealth,
  getJob,
  getVideos,
  getYouTubeId,
  hitKey,
  ingestVideo,
  isYouTubeUrl,
  searchTranscripts,
  searchVideo,
} from "../lib/api";
import type {
  IndexedVideo,
  IngestLanguage,
  SearchHit,
  TrackedJob,
  VideoSearchGroup,
} from "../types/api";

const RECENT_JOBS_KEY = "clipknot.recent-job-ids";
const JOB_TIMES_KEY = "clipknot.job-start-times";
const JOB_END_TIMES_KEY = "clipknot.job-end-times";
const STORAGE_EVENT = "clipknot:storage";
const EMPTY_IDS: string[] = [];
const EMPTY_TIMES: Record<string, number> = {};

const SAMPLE_QUERIES = [
  "saffron terrorism",
  "भारतीय अर्थव्यवस्था की स्थिति",
  "infrastructure speech",
];
const PER_VIDEO_LIMIT = 4;

function isTerminalStatus(status: TrackedJob["status"] | undefined): boolean {
  return status === "completed" || status === "failed" || status === "quota_blocked";
}

function subscribeStorage(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(STORAGE_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(STORAGE_EVENT, callback);
  };
}

let cachedIdsRaw: string | null = null;
let cachedIdsParsed: string[] = EMPTY_IDS;

function getStoredJobIds(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_JOBS_KEY);
    if (raw === cachedIdsRaw) return cachedIdsParsed;
    cachedIdsRaw = raw;
    if (!raw) {
      cachedIdsParsed = EMPTY_IDS;
      return cachedIdsParsed;
    }
    const parsed = JSON.parse(raw);
    cachedIdsParsed = Array.isArray(parsed)
      ? parsed.filter((id): id is string => typeof id === "string").slice(0, 5)
      : EMPTY_IDS;
    return cachedIdsParsed;
  } catch {
    return EMPTY_IDS;
  }
}

let cachedTimesRaw: string | null = null;
let cachedTimesParsed: Record<string, number> = EMPTY_TIMES;

function getStoredJobTimes(): Record<string, number> {
  try {
    const raw = localStorage.getItem(JOB_TIMES_KEY);
    if (raw === cachedTimesRaw) return cachedTimesParsed;
    cachedTimesRaw = raw;
    if (!raw) {
      cachedTimesParsed = EMPTY_TIMES;
      return cachedTimesParsed;
    }
    const parsed = JSON.parse(raw);
    cachedTimesParsed =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, number>)
        : EMPTY_TIMES;
    return cachedTimesParsed;
  } catch {
    return EMPTY_TIMES;
  }
}

let cachedEndTimesRaw: string | null = null;
let cachedEndTimesParsed: Record<string, number> = EMPTY_TIMES;

function getStoredJobEndTimes(): Record<string, number> {
  try {
    const raw = localStorage.getItem(JOB_END_TIMES_KEY);
    if (raw === cachedEndTimesRaw) return cachedEndTimesParsed;
    cachedEndTimesRaw = raw;
    if (!raw) {
      cachedEndTimesParsed = EMPTY_TIMES;
      return cachedEndTimesParsed;
    }
    const parsed = JSON.parse(raw);
    cachedEndTimesParsed =
      parsed && typeof parsed === "object"
        ? (parsed as Record<string, number>)
        : EMPTY_TIMES;
    return cachedEndTimesParsed;
  } catch {
    return EMPTY_TIMES;
  }
}

function saveStoredJob(
  jobId: string,
  currentIds: string[],
  currentTimes: Record<string, number>,
  currentEndTimes: Record<string, number>,
) {
  const nextIds = [jobId, ...currentIds.filter((id) => id !== jobId)].slice(0, 5);
  const nextTimes = { ...currentTimes, [jobId]: Date.now() };
  const nextEndTimes = { ...currentEndTimes };
  delete nextEndTimes[jobId];
  try {
    localStorage.setItem(RECENT_JOBS_KEY, JSON.stringify(nextIds));
    localStorage.setItem(JOB_TIMES_KEY, JSON.stringify(nextTimes));
    localStorage.setItem(JOB_END_TIMES_KEY, JSON.stringify(nextEndTimes));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

function markJobEndTimes(finishedIds: string[], currentEndTimes: Record<string, number>) {
  if (!finishedIds.length) return;
  let changed = false;
  const nextEndTimes = { ...currentEndTimes };
  const now = Date.now();
  for (const id of finishedIds) {
    if (nextEndTimes[id] == null) {
      nextEndTimes[id] = now;
      changed = true;
    }
  }
  if (!changed) return;
  try {
    localStorage.setItem(JOB_END_TIMES_KEY, JSON.stringify(nextEndTimes));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

function removeStoredJobs(
  missingIds: string[],
  currentIds: string[],
  currentTimes: Record<string, number>,
  currentEndTimes: Record<string, number>,
) {
  if (!missingIds.length) return;
  const drop = new Set(missingIds);
  const nextIds = currentIds.filter((id) => !drop.has(id));
  const nextTimes = { ...currentTimes };
  const nextEndTimes = { ...currentEndTimes };
  for (const id of missingIds) {
    delete nextTimes[id];
    delete nextEndTimes[id];
  }
  try {
    localStorage.setItem(RECENT_JOBS_KEY, JSON.stringify(nextIds));
    localStorage.setItem(JOB_TIMES_KEY, JSON.stringify(nextTimes));
    localStorage.setItem(JOB_END_TIMES_KEY, JSON.stringify(nextEndTimes));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

function resetStoredJobTime(jobId: string, currentTimes: Record<string, number>) {
  const nextTimes = { ...currentTimes, [jobId]: Date.now() };
  try {
    localStorage.setItem(JOB_TIMES_KEY, JSON.stringify(nextTimes));
    window.dispatchEvent(new Event(STORAGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export default function Home() {
  const [activeView, setActiveView] = useState<WorkspaceView>("search");
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [health, setHealth] = useState<HealthState>("loading");
  const [healthError, setHealthError] = useState("");
  const [healthRetry, setHealthRetry] = useState(0);

  const [query, setQuery] = useState("");
  const [aiFilter, setAiFilter] = useState(false);
  const [searchedQuery, setSearchedQuery] = useState("");
  const [searchState, setSearchState] = useState<SearchState>("idle");
  const [searchError, setSearchError] = useState("");
  const [groups, setGroups] = useState<VideoSearchGroup[]>([]);
  const [hasMoreByVideo, setHasMoreByVideo] = useState<Record<string, boolean>>({});
  const [selectedKey, setSelectedKey] = useState("");
  const [embedSession, setEmbedSession] = useState<{
    videoId: string;
    initialStart: number;
  }>({ videoId: "", initialStart: 0 });
  const [videoFilter, setVideoFilter] = useState("all");
  const [loadingVideo, setLoadingVideo] = useState("");

  const [ingestUrl, setIngestUrl] = useState("");
  const [ingestLanguage, setIngestLanguage] = useState<IngestLanguage>("en");
  const [ingestSubmitting, setIngestSubmitting] = useState(false);
  const [ingestError, setIngestError] = useState("");
  const [jobs, setJobs] = useState<Record<string, TrackedJob>>({});
  const [clock, setClock] = useState(0);

  const recentJobIds = useSyncExternalStore(
    subscribeStorage,
    getStoredJobIds,
    () => EMPTY_IDS,
  );
  const jobTimes = useSyncExternalStore(
    subscribeStorage,
    getStoredJobTimes,
    () => EMPTY_TIMES,
  );
  const jobEndTimes = useSyncExternalStore(
    subscribeStorage,
    getStoredJobEndTimes,
    () => EMPTY_TIMES,
  );

  const [indexedVideos, setIndexedVideos] = useState<IndexedVideo[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [libraryError, setLibraryError] = useState("");

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const completedRefreshedRef = useRef<Set<string>>(new Set());

  const ready = health === "ok";
  const activeJob = recentJobIds.length ? jobs[recentJobIds[0]] : undefined;
  const ingestBusy =
    activeJob?.status === "pending" || activeJob?.status === "processing";

  const activeJobKey = recentJobIds
    .filter((id) => !isTerminalStatus(jobs[id]?.status))
    .join(",");

  useEffect(() => {
    if (!activeJobKey) return;
    const initial = window.setTimeout(() => setClock(Date.now()), 0);
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => {
      window.clearTimeout(initial);
      window.clearInterval(timer);
    };
  }, [activeJobKey]);

  // Poll /health until ready (and recover if backend was temporarily unreachable).
  useEffect(() => {
    let disposed = false;
    let controller: AbortController | undefined;
    let timerId: number | undefined;

    const check = async () => {
      controller?.abort();
      controller = new AbortController();
      try {
        const response = await getHealth(controller.signal);
        if (disposed) return;
        if (response.status === "ok") {
          setHealth("ok");
          setHealthError("");
          return;
        }
        setHealth("loading");
        setHealthError("");
      } catch (err) {
        if (disposed || (err instanceof DOMException && err.name === "AbortError")) {
          return;
        }
        setHealth("error");
        setHealthError(
          err instanceof Error
            ? err.message
            : "Backend or vector store is unreachable.",
        );
      }
      if (!disposed) {
        timerId = window.setTimeout(check, 4000);
      }
    };

    void check();
    return () => {
      disposed = true;
      controller?.abort();
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [healthRetry]);

  const refreshVideos = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await getVideos(signal);
      setIndexedVideos(response);
      setLibraryError("");
    } catch {
      // Non-fatal if /videos is temporarily unavailable or aborted.
    }
  }, []);

  useEffect(() => {
    if (!ready) return;
    let disposed = false;
    const controller = new AbortController();
    void getVideos(controller.signal)
      .then((response) => {
        if (!disposed) {
          setIndexedVideos(response);
          setLibraryError("");
        }
      })
      .catch(() => {
        // Non-fatal if /videos is temporarily unavailable or aborted.
      });
    return () => {
      disposed = true;
      controller.abort();
    };
  }, [ready]);

  // Poll only non-terminal recent jobs while backend is ready.
  useEffect(() => {
    if (!ready || !activeJobKey) return;
    const targets = activeJobKey.split(",");
    let disposed = false;
    let controller: AbortController | undefined;

    const poll = async () => {
      controller?.abort();
      controller = new AbortController();
      const updates = await Promise.allSettled(
        targets.map((id) => getJob(id, controller?.signal)),
      );
      if (disposed) return;

      let shouldRefreshLibrary = false;
      const newlyFinished: string[] = [];
      const missingIds: string[] = [];
      const resolvedUpdates: Array<{ id: string; value: TrackedJob }> = [];

      updates.forEach((result, idx) => {
        const id = targets[idx];
        if (result.status !== "fulfilled") {
          if (
            result.reason instanceof Error &&
            result.reason.message === "job not found"
          ) {
            missingIds.push(id);
          }
          return;
        }
        resolvedUpdates.push({ id, value: { job_id: id, ...result.value } });
        if (isTerminalStatus(result.value.status)) {
          newlyFinished.push(id);
        }
        if (
          result.value.status === "completed" &&
          !completedRefreshedRef.current.has(id)
        ) {
          completedRefreshedRef.current.add(id);
          shouldRefreshLibrary = true;
        }
      });

      if (resolvedUpdates.length) {
        setJobs((current) => {
          const next = { ...current };
          for (const item of resolvedUpdates) {
            next[item.id] = item.value;
          }
          return next;
        });
      }
      if (newlyFinished.length) {
        markJobEndTimes(newlyFinished, getStoredJobEndTimes());
      }
      if (missingIds.length) {
        removeStoredJobs(
          missingIds,
          getStoredJobIds(),
          getStoredJobTimes(),
          getStoredJobEndTimes(),
        );
      }
      if (shouldRefreshLibrary) {
        void refreshVideos();
      }
    };

    void poll();
    const timer = window.setInterval(poll, 4000);
    return () => {
      disposed = true;
      controller?.abort();
      window.clearInterval(timer);
    };
  }, [ready, activeJobKey, refreshVideos]);

  const visibleGroups =
    videoFilter === "all"
      ? groups
      : groups.filter((group) => group.video_id === videoFilter);
  const visibleHits: SearchHit[] = visibleGroups.flatMap((group) => group.hits);
  const selected =
    visibleHits.find((hit) => hitKey(hit) === selectedKey) ?? visibleHits[0];

  const selectHit = useCallback((hit: SearchHit | undefined) => {
    if (!hit) {
      setSelectedKey("");
      return;
    }
    setSelectedKey(hitKey(hit));
    const vid = getYouTubeId(hit);
    const startSec = Math.max(0, Math.floor(hit.start_s));
    setEmbedSession((current) =>
      current.videoId === vid ? current : { videoId: vid, initialStart: startSec },
    );
  }, []);

  const runSearch = useCallback(
    async (searchQuery: string, preserveFilter = true) => {
      const trimmed = searchQuery.trim();
      if (!trimmed || !ready) return;
      setSearchState("searching");
      setSearchError("");
      try {
        const response = await searchTranscripts(trimmed, 10, PER_VIDEO_LIMIT, aiFilter);
        const nextGroups = response.groups ?? [];
        setGroups(nextGroups);
        setSearchedQuery(trimmed);
        if (!preserveFilter) {
          setVideoFilter("all");
        }
        setSearchState("success");

        const moreMap: Record<string, boolean> = {};
        for (const group of nextGroups) {
          moreMap[group.video_id] = group.hits.length >= PER_VIDEO_LIMIT;
        }
        setHasMoreByVideo(moreMap);

        const activeGroups =
          preserveFilter && videoFilter !== "all"
            ? nextGroups.filter((g) => g.video_id === videoFilter)
            : nextGroups;
        const firstHit = activeGroups[0]?.hits[0] ?? nextGroups[0]?.hits[0];
        selectHit(firstHit);
      } catch (err) {
        setSearchState("error");
        setSearchError(
          err instanceof Error ? err.message : "Search is temporarily unavailable.",
        );
      }
    },
    [ready, selectHit, videoFilter],
  );

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void runSearch(query, true);
  }

  function handleVideoFilterChange(nextFilter: string) {
    setVideoFilter(nextFilter);
    const nextGroups =
      nextFilter === "all"
        ? groups
        : groups.filter((group) => group.video_id === nextFilter);
    const nextHits = nextGroups.flatMap((g) => g.hits);
    if (!nextHits.some((h) => hitKey(h) === selectedKey)) {
      selectHit(nextHits[0]);
    }
  }

  function handleSearchSpecificVideo(videoId: string) {
    setDrawerOpen(false);
    setActiveView("search");
    handleVideoFilterChange(videoId);
    window.requestAnimationFrame(() => {
      searchInputRef.current?.focus();
    });
  }

  async function handleIngest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIngestError("");
    const trimmedUrl = ingestUrl.trim();
    if (!isYouTubeUrl(trimmedUrl)) {
      setIngestError("Enter a valid youtube.com or youtu.be video URL.");
      return;
    }

    setIngestSubmitting(true);
    try {
      const response = await ingestVideo(trimmedUrl, ingestLanguage);
      const pendingJob: TrackedJob = {
        job_id: response.job_id,
        status: "pending",
        video_id: null,
        error: null,
      };
      setJobs((current) => ({ ...current, [response.job_id]: pendingJob }));
      saveStoredJob(response.job_id, recentJobIds, jobTimes, jobEndTimes);
      setIngestUrl("");
    } catch (err) {
      setIngestError(
        err instanceof Error ? err.message : "Could not start ingestion.",
      );
    } finally {
      setIngestSubmitting(false);
    }
  }

  function handleRecheckJob(id: string) {
    resetStoredJobTime(id, jobTimes);
    void getJob(id)
      .then((update) => {
        setJobs((current) => ({ ...current, [id]: { job_id: id, ...update } }));
        if (isTerminalStatus(update.status)) {
          markJobEndTimes([id], getStoredJobEndTimes());
        }
        if (update.status === "completed") void refreshVideos();
      })
      .catch((err) => {
        if (err instanceof Error && err.message === "job not found") {
          removeStoredJobs(
            [id],
            getStoredJobIds(),
            getStoredJobTimes(),
            getStoredJobEndTimes(),
          );
        }
      });
  }

  async function handleLoadMore(videoId: string, offset: number) {
    if (loadingVideo === videoId) return;
    const activeQuery = searchedQuery || query.trim();
    if (!activeQuery) return;
    setLoadingVideo(videoId);
    try {
      const response = await searchVideo(
        videoId,
        activeQuery,
        offset,
        PER_VIDEO_LIMIT,
      );
      setGroups((current) =>
        current.map((group) => {
          if (group.video_id !== videoId) return group;
          const existing = new Set(group.hits.map(hitKey));
          const merged = [
            ...group.hits,
            ...response.hits.filter((hit) => !existing.has(hitKey(hit))),
          ];
          return { ...group, hits: merged };
        }),
      );
      setHasMoreByVideo((current) => ({ ...current, [videoId]: response.has_more }));
    } catch (err) {
      setSearchError(
        err instanceof Error ? err.message : "Could not load more moments.",
      );
    } finally {
      setLoadingVideo("");
    }
  }

  async function handleDeleteVideo(videoId: string): Promise<boolean> {
    setDeletingId(videoId);
    setLibraryError("");
    try {
      await deleteVideo(videoId);
      setIndexedVideos((current) =>
        current.filter((video) => video.video_id !== videoId),
      );
      setGroups((current) => current.filter((group) => group.video_id !== videoId));
      if (selected?.video_id === videoId) {
        selectHit(undefined);
      }
      if (videoFilter === videoId) {
        setVideoFilter("all");
      }
      return true;
    } catch (err) {
      setLibraryError(
        err instanceof Error ? err.message : "Could not remove this video.",
      );
      return false;
    } finally {
      setDeletingId(null);
    }
  }

  const embedInitialStart =
    selected && getYouTubeId(selected) === embedSession.videoId
      ? embedSession.initialStart
      : selected
        ? Math.max(0, Math.floor(selected.start_s))
        : 0;

  return (
    <div className="app-shell">
      <Header
        health={health}
        healthError={healthError}
        activeView={activeView}
        videoCount={indexedVideos.length}
        drawerOpen={drawerOpen}
        onSelectView={setActiveView}
        onToggleDrawer={() => setDrawerOpen((value) => !value)}
        onRetryHealth={() => {
          setHealth("loading");
          setHealthError("");
          setHealthRetry((value) => value + 1);
        }}
      />

      <IngestDrawer
        open={drawerOpen}
        ready={ready}
        ingestUrl={ingestUrl}
        ingestLanguage={ingestLanguage}
        ingestError={ingestError}
        ingestSubmitting={ingestSubmitting}
        ingestBusy={ingestBusy}
        recentJobIds={recentJobIds}
        jobs={jobs}
        jobTimes={jobTimes}
        jobEndTimes={jobEndTimes}
        clock={clock}
        onUrlChange={setIngestUrl}
        onLanguageChange={setIngestLanguage}
        onSubmit={handleIngest}
        onTestVideo={handleSearchSpecificVideo}
        onRecheckJob={handleRecheckJob}
        onClose={() => setDrawerOpen(false)}
      />

      <main>
        {activeView === "search" ? (
          <>
            <SearchBar
              ready={ready}
              query={query}
              searchState={searchState}
              searchError={searchError}
              videoFilter={videoFilter}
              aiFilter={aiFilter}
              groups={groups}
              indexedVideos={indexedVideos}
              samples={SAMPLE_QUERIES}
              inputRef={searchInputRef}
              onQueryChange={setQuery}
              onClearQuery={() => {
                setQuery("");
                searchInputRef.current?.focus();
              }}
              onVideoFilterChange={handleVideoFilterChange}
              onAiFilterChange={setAiFilter}
              onSubmit={handleSearch}
              onSelectSample={(sample) => {
                setQuery(sample);
                void runSearch(sample, true);
              }}
            />

            <ResultsWorkspace
              searchState={searchState}
              searchedQuery={searchedQuery}
              groups={groups}
              visibleGroups={visibleGroups}
              visibleHits={visibleHits}
              selected={selected}
              embedInitialStart={embedInitialStart}
              hasMoreByVideo={hasMoreByVideo}
              loadingVideo={loadingVideo}
              onSelectHit={selectHit}
              onLoadMore={handleLoadMore}
              onClearFilter={() => handleVideoFilterChange("all")}
            />
          </>
        ) : (
          <VideoLibrary
            ready={ready}
            videos={indexedVideos}
            deletingId={deletingId}
            libraryError={libraryError}
            onRefresh={() => void refreshVideos()}
            onDelete={handleDeleteVideo}
            onSearchVideo={handleSearchSpecificVideo}
            onOpenIngest={() => setDrawerOpen(true)}
          />
        )}
      </main>

      <footer>
        <span>ClipKnot</span>
        <span>Multilingual Newsroom Archive</span>
      </footer>
    </div>
  );
}
