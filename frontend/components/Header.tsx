"use client";

import { ChevronIcon } from "./Icons";

export type HealthState = "loading" | "ok" | "error";
export type WorkspaceView = "search" | "library";

type HeaderProps = {
  health: HealthState;
  healthError: string;
  activeView: WorkspaceView;
  videoCount: number;
  drawerOpen: boolean;
  onSelectView: (view: WorkspaceView) => void;
  onToggleDrawer: () => void;
  onRetryHealth: () => void;
};

export function Header({
  health,
  healthError,
  activeView,
  videoCount,
  drawerOpen,
  onSelectView,
  onToggleDrawer,
  onRetryHealth,
}: HeaderProps) {
  const statusLabel =
    health === "ok"
      ? "Ready"
      : health === "loading"
        ? "Warming up (~100s)…"
        : "Backend unreachable";

  return (
    <>
      <header className="topbar">
        <div className="topbar-inner">
          <div className="topbar-left">
            <button
              type="button"
              className="brand"
              onClick={() => onSelectView("search")}
              aria-label="ClipKnot Search Archive"
            >
              <span className="brand-mark" aria-hidden="true">
                <span />
                <span />
              </span>
              <span className="brand-copy">
                <strong>ClipKnot</strong>
                <small>Broadcast Transcript Intelligence</small>
              </span>
            </button>

            <nav className="primary-nav" aria-label="Workspace views">
              <button
                type="button"
                className={`nav-tab ${activeView === "search" ? "is-active" : ""}`}
                aria-current={activeView === "search" ? "page" : undefined}
                onClick={() => onSelectView("search")}
              >
                Search Archive
              </button>
              <button
                type="button"
                className={`nav-tab ${activeView === "library" ? "is-active" : ""}`}
                aria-current={activeView === "library" ? "page" : undefined}
                onClick={() => onSelectView("library")}
              >
                Indexed Library
                <span className="nav-count">{videoCount}</span>
              </button>
            </nav>
          </div>

          <div className="header-actions">
            <div className={`status-pill is-${health}`} role="status">
              <span className="status-dot" />
              <span className="health-label">API</span>
              <span>{statusLabel}</span>
            </div>

            <button
              className={`ingest-toggle ${drawerOpen ? "is-open" : ""}`}
              type="button"
              onClick={onToggleDrawer}
              aria-expanded={drawerOpen}
              aria-controls="ingest-drawer"
            >
              <span className="plus">{drawerOpen ? "−" : "+"}</span>
              <span>Ingest Video</span>
              <ChevronIcon open={drawerOpen} />
            </button>
          </div>
        </div>
      </header>

      {health !== "ok" && (
        <div
          className={`readiness-banner ${health === "error" ? "is-error" : ""}`}
          role="status"
        >
          <strong>
            {health === "loading"
              ? "Backend warming up (~100s)"
              : "Backend or Qdrant unreachable"}
          </strong>
          <span>
            {health === "loading"
              ? "Search and ingest unlock automatically once BGE-M3 finishes loading."
              : `${healthError} Retrying automatically.`}
          </span>
          {health === "error" && (
            <button type="button" onClick={onRetryHealth}>
              Retry now
            </button>
          )}
        </div>
      )}
    </>
  );
}
