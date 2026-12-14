# ADR-018: Hybrid Sparse + Dense Search Deferred to Stage 3/4

**Status:** Accepted (Stage 2 — deferred implementation)
**Date:** 2026-12-14
**Deciders:** Yash (with Gemini input)

## Context
During Stage 2 multi-video testing on `clipknot_chunks`, a single-word Romanized query (`modi`) returned dense-only BGE-M3 cosine scores around `0.39–0.42` on unrelated English/Hinglish snippets (e.g., `"hydration so hydration मतलब"` scored `0.420`), slightly above a relevant Hindi segment mentioning `"नरेंद्र मोदी"` (`0.418`).

Dense-only vectors (`BAAI/bge-m3` 1024-dim) capture semantic similarity well on phrase queries, but lack sharp lexical anchoring on short proper nouns and cannot cross-boost Romanized queries (`modi`) against Devanagari tokens (`मोदी`) via substring matching alone.

## Decision
- **For Stage 2 (now):** Keep the existing 1024-dim dense-only Qdrant collection (`clipknot_chunks`) with zero re-indexing. Keep `min_score=0.0` by default (never hide possible outcomes from the human-in-the-loop reviewer; `min_score` remains an optional query param) and apply a small ranking boost when query tokens appear literally in `text` (and a tiny tiebreaker for `title`).
- **For Stage 3/4 (deferred):** When upgrading retrieval quality further, adopt **hybrid sparse + dense search** in Qdrant (e.g., BGE-M3 dense + sparse/SPLADE or BM25/Qdrant `Prefetch` + RRF fusion, plus optional transliteration/script normalization for Romanized ↔ Devanagari proper nouns).

## Alternatives Considered
- **Re-index now with BGE-M3 sparse vectors + named vectors** — rejected for Stage 2: requires recreating the Qdrant collection, re-embedding all videos, and doubling vector storage on Qdrant Cloud free tier before Stage 2 end-to-end validation is closed.
- **Raise `score_threshold` to > 0.42** — rejected: drops genuine cross-lingual Hindi matches (`0.418` for `"नरेंद्र मोदी"`).

## Consequences
- Stage 2 stays fast, free-tier minimal, and requires no collection migration.
- Short 1-word proper-noun queries still rely on dense semantics for cross-script matches until Stage 3/4 hybrid search is introduced.

## Notes
Related: ADR-012 (BGE-M3), `docs/future_check.md` (Whisper special tokens & Urdu-script segments).
