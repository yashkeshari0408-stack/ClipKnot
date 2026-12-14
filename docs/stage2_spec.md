# ClipKnot — Stage 2 Spec (CLOSED)

> Supersedes stage2_spec_v2.md. Stage 2 is complete as of this version. Audio
> enhancement (formerly priority #5) is moved out of Stage 2 entirely — see
> "Moved out" section below.

## Final status

| # | Item | Status |
|---|---|---|
| 1 | Chunker window retune | ✅ Done — measured (+0.012–0.017 mean lift), re-indexed into `clipknot_chunks`, verified live via `/search` |
| 2 | Confidence gate | ✅ Done — empirically corrected to `avg_logprob < -1.0` only (the other two ADR-010 thresholds were miscalibrated for Devanagari, dropped), wired into `merge.py`, cross-verified via `diagnose_gate.py` |
| 3 | Sarvam routing | Parked → moved to Stage 4 (editorial-input-quality decision, not a retrieval fix — see ADR-001 update, stage2_spec_v2). Router (`transcribe.py`), `transcribe_sarvam.py`, language-tag ingest flow all built and preserved, not activated. |
| 4 | Async ingest | ✅ Done — Neon jobs table, `POST /ingest` + `GET /jobs/{id}`, single polling worker, atomic job-claim, verified end-to-end with a real job run (pending→processing→completed observed) |
| 5 | Audio enhancement | **Moved out of Stage 2** — see below |

## Moved out: audio enhancement → later stage (post Stage 4, evidence-gated)

Original placement (v1/v2) was "last priority, gated on the confidence gate showing noise-caused failures." That gate has now run on real data (299 segments) and found **zero evidence of noise-caused failures** — the 9 flagged segments are crosstalk/fragments/degenerate loops, not audio-quality issues an `afftdn`/DeepFilterNet pass would fix (ADR-010 update, confidence gate report).

Given that, building the enhancement stack (ffmpeg noise-floor check → DeepFilterNet/Demucs escalation → A/B verification, per ADR-003) now would be speculative infrastructure with **no current evidence it's needed** — the same pattern this project has repeatedly avoided (VAD-early, HF-cloud, per-content routing, multi-worker). Moved to a later stage, to be revisited only if:
- A future video's confidence-gate output specifically implicates audio noise (not crosstalk/fragments) as the flagged-segment cause, or
- Real newsroom field-report footage (as opposed to studio debate audio) is ingested, where noise is a genuinely different and more likely problem than what's been tested so far.

ADR-003 stands as written (the conditional/A/B-tested design is still correct *if and when* built) — only the trigger for building it has moved later and become stricter.

## Stage 2 done means — achieved
Chunker retuned + re-validated ✅ · gate built with engine-branching (Groq real thresholds, Sarvam bypass via structural None-check) ✅ · async ingest working end-to-end ✅ · Sarvam formally parked as Stage 4 input with router/integration preserved and documented ✅ · enhancement stack explicitly deferred with a clear, evidence-based re-trigger condition ✅

## What's next (per Yash's direction)
1. ✅ Frontend catch-up — wired the Next.js UI (`frontend/app/page.tsx`) to the async `/ingest` + `/jobs/{id}` flow.
2. ✅ Grouped search + per-video data layout + video management — `/search` now uses Qdrant `query_points_groups(group_by="video_id")` (with over-fetch fallback) so every matching video appears in its own UI section; pipeline artifacts now live per-video under `data/videos/{video_id}/`; `GET /videos` + `DELETE /videos/{id}` wired into the UI for managing/deleting indexed videos.
3. Second-video validation — run a genuinely new Hindi debate through the full async pipeline end-to-end via the UI and verify grouped search + delete management on both Yash's and Pranjal's laptops before closing Stage 2 ADRs and merging `mixup` → `developer`.

## Relevant ADRs
001 (ASR choice — Sarvam scope narrowed) · 002 (jobs table) · 003 (enhancement — deferred further, trigger tightened) · 004 (Redis) · 005 (editorial agent) · 008 (diarization) · 009 (chunking) · 010 (trust ASR / gate — fully evidence-updated) · 011 (sync→async, fulfilled) · 012 (BGE-M3) · 013 (ASR resilience) · 014 (frontend/backend separation) · 015 (multi-worker deferred) · 016 (Qdrant Cloud) · 017 (async ingest)
