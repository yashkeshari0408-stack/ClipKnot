# ClipKnot

AI pipeline turning broadcast/YouTube video into searchable transcripts (and later, review-ready editorial assets) for Indian newsrooms. Solo build, free-tier APIs + self-hosted infra, DevOps/AI portfolio piece.

## Current focus
**Stage 1 and Stage 2 are both DONE and validated end-to-end.** Full pipeline (`ingest→split→transcribe→merge→chunker→index`), FastAPI backend (`/health`, `/search`, `/ingest`, `/jobs/{id}`), Next.js frontend (search only, not yet wired to async ingest), Neon jobs table + polling worker, and Qdrant Cloud (not embedded) all work — proven on a real 36-min Hindi video.

**Stage 2 close-out summary** (full detail in `docs/stage2_spec.md`):
1. Chunker retuned to tight windows — measured relevance lift (+0.012–0.017 mean), re-indexed into `clipknot_chunks` on Qdrant Cloud, verified live.
2. Confidence gate built — `avg_logprob < -1.0` only (the ADR-010 draft's other two thresholds, `no_speech_prob`/`compression_ratio`, were empirically found miscalibrated for Devanagari — 92%/high false-positive rates — and dropped).
3. Sarvam — investigated thoroughly, NOT adopted for retrieval (clean transcripts didn't move search scores; window size was the real lever, not ASR engine). Parked as a Stage 4 editorial-readability input instead (properly punctuated Hindi matters for draft articles, not search ranking). Router/integration built and preserved, not activated.
4. Async ingest — Neon jobs table, single polling worker, verified end-to-end with a real job run.
5. Audio enhancement — moved OUT of Stage 2 to a later stage. Confidence-gate evidence showed zero noise-caused failures on real data; building the enhancement stack now would be speculative. Revisit only if a future gate run implicates real noise, or real field-report (vs. studio) footage is ingested.

**Now doing:** (a) run a genuinely new second Hindi video through the full async pipeline via the UI (`/ingest` + `/jobs/{id}` + `pipeline/worker.py`) to validate Stage 2's findings past n=1, and (b) verify the full setup works end-to-end on a second laptop before merging `mixup` → `developer`. *(Note: the Next.js frontend async `/ingest` + `/jobs/{id}` flow is now wired in `frontend/app/page.tsx`.)*

## How to work with me
- Socratic method: give me the shape, decisions, hints — let me write the code. Don't hand me finished solutions unless I ask.
- Explain trade-offs and name alternatives; reasoning over answers.
- Be direct about mistakes and bad ideas — including mine. Honesty over agreement.
- Flag uncertainty. Don't state guesses as facts, especially API/library versions — verify, don't assume (a real qdrant-client method was removed between versions; Sarvam's SDK type docs said "word-level" when real output was paragraph-level; both caught by reading source directly, not trusting docs).
- When a plausible-sounding hypothesis exists (e.g. "ASR noise caps quality"), test it directly with a controlled comparison before building around it — see ADR-010's history for what happens when that step is skipped.

## Hard constraints
- **Hardware:** 8GB Windows laptop. Heavy ML → Colab, not local (BGE-M3 measured safe locally at ~1.7GB RAM — ADR-012).
- **Dev environment:** Windows-native. WSL2/Docker/Minikube only at the Kubernetes stage. (Qdrant is now Cloud-hosted, not embedded — a managed API connection, not local infra, so this doesn't conflict with the constraint — ADR-016.)
- **Free tiers only.** Groq (25MB/request, 2,000 req/day, 7,200 audio-sec/hour), Sarvam (**~100 credits total on free tier — much tighter than Groq, don't casually re-test**), Gemini Flash. Provider-swap interfaces to avoid lock-in.
- **Data:** public YouTube only. Never internal footage on free-tier APIs.
- **Qdrant:** Cloud-hosted (`QDRANT_URL`/`QDRANT_API_KEY` in `.env`), not the old embedded `data/qdrant_storage` (kept as untouched local backup only).
- **Postgres:** Neon (`DATABASE_URL` in `.env`) — chosen directly as the production DB, no local-Postgres step. `shared/db.py` uses Neon's HTTPS `/sql` endpoint (`httpx` over port `443`) instead of `psycopg2` over port `5432`, so it works even on networks that block outbound TCP/5432.

## Decisions are recorded — check `docs/adr/` before proposing changes
If a proposal contradicts an accepted ADR, say so and cite it. Key ones (17 total, see `docs/adr/`):
- ADR-009: transport ≠ semantic chunking. `-c copy` on FLAC segments clones a stale duration header — must re-encode.
- ADR-010: gate the ASR output. Built and empirically corrected — `avg_logprob < -1.0` only; the other two original thresholds don't work on Hindi. **ASR engine was tested and found NOT to be the primary relevance cap** — window size was (see below).
- ADR-011: Stage 1 was deliberately synchronous — fulfilled its purpose (justified ADR-002/017's async work). Search itself stays synchronous even now — only `/ingest` is async.
- ADR-012: BGE-M3 chosen over e5/routing, run via sentence-transformers (FastEmbed doesn't package m3).
- ADR-013: ASR resilience — client timeout 300s, single retry authority, FLAC→WAV fallback on persistent 5xx.
- ADR-014: frontend/backend split over HTTP only, `shared/config.py` single source of truth for model/collection names — **but verify every consumer actually imports it**; `index.py` was once found hardcoding the collection name despite config existing, silently defeating the single-source-of-truth guarantee.
- ADR-015: multi-worker concurrency deferred (single worker is enough for current volume) — revisit at real production-deployment scoping, note re free-tier cloud VM options.
- ADR-016: Qdrant Cloud over embedded/Docker — resolves the file-lock conflict between concurrent worker+backend without violating the Windows-native/no-Docker-yet constraint.
- ADR-017: async ingest — Neon jobs table + single polling worker, atomic job-claim (`FOR UPDATE SKIP LOCKED`).

## The window-size finding (important, easy to forget)
A multi-week investigation into "does cleaner Hindi ASR (Sarvam) improve search relevance" found the answer is **no** (~0.009 mean difference, noise-level) — but along the way discovered the REAL lever: **window size**. Tight ~4-sentence windows lifted relevance +0.017 mean, identical for both ASR engines. The chunker is now tuned to this. If tempted to revisit ASR-engine choice for retrieval quality, re-read `docs/learnings.md`'s entry on this before spending effort — it's been tested, twice, controlled for confounds.

## Project structure
```
pipeline/   ingest→index scripts + worker.py (async job processor) + transcribe_sarvam.py (built, not activated)
backend/    FastAPI — /health, /search (grouped by video_id), /ingest, /jobs/{id}, /videos
frontend/   Next.js — grouped search UI + async /ingest & /jobs/{id} polling + indexed videos management
shared/     config.py (model/collection/Qdrant/Postgres/per-video paths), db.py (Neon HTTPS /sql)
docs/       stage2_spec.md (current), clipknot_stage1_spec.md (historical), roadmap_v2 (structure only), adr/ (18), learnings.md, future_check.md, future_check_pranjal.md
data/       (gitignored) per-video folders under data/videos/{video_id}/ + embedded Qdrant backup (unused)
```

## Project docs
- `docs/adr/` — decisions, source of truth (000 template, 001–018)
- `docs/stage2_spec.md` — Stage 2 close-out + what's-next (current build sheet)
- `docs/clipknot_stage1_spec.md` — Stage 1 build sheet (historical, done)
- `docs/media_ai_pipeline_roadmap_v2.md` — overall map (structure current; defers to ADRs/stage specs on detail)
- `docs/learnings.md` — reasoning/debugging log, the "why" behind decisions — read before re-deciding something already tested
- `docs/future_check.md` — Yash's open assumptions/blockers to watch, with a Resolved section for closed ones
- `docs/future_check_pranjal.md` — Pranjal's separate open/resolved assumptions and blockers (keeps collaborator blockers isolated while ADRs remain shared)

## Collaborators
- **Yash** and **Pranjal** collaborate on this repo with separated tasks.
- **Common:** `docs/adr/` (all ADRs apply to both), `CLAUDE.md`, `docs/stage2_spec.md` (and future `stageN_spec.md`), `docs/learnings.md`.
- **Separate:** `docs/future_check.md` (Yash) vs `docs/future_check_pranjal.md` (Pranjal).

## Conventions
- Every significant decision → new ADR in `docs/adr/` (using `000-template.md`). *(Pending Stage 2 close-out: decide whether to formalize the Neon HTTPS `/sql` + Qdrant `port=443` switch as ADR-018 alongside remaining Stage 2 fixes.)*
- Starting a new stage → create `docs/stageN_spec.md` modeled on Stage 1 and Stage 2 specs, carrying forward current updates and context from its predecessor.
- Keep docs updated in real time as work happens (`CLAUDE.md`, `docs/stageN_spec.md`, `docs/future_check*.md`, `docs/learnings.md`).
- Non-obvious bugs/reasoning → entry in `docs/learnings.md` (question/answer/transferable lesson format) — Yash and Claude (chat) write these manually; not delegated to Claude Code.
- `.env` gitignored, never commit keys. Verify with `git check-ignore -v` after any fresh git init.
- Commit granularity: one logical unit per commit, clear messages, no AI co-author trailers.
- Branch model: `main` (stable/validated) ← `developer` (integration) ← feature branches named for the work, not the stage (e.g. `frontend-async-ingest`, not `stage2`).
- When `git add` errors on one bad pathspec mid-command, everything after it silently doesn't stage — always `git status` after any `add` that errored.

## personal instruction
Every response should start with my name — Yash (or Pranjal when Pranjal is using his own session).