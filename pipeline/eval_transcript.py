"""
Standalone transcript accuracy evaluator: ClipKnot vs. YouTube captions (.vtt).

Computes CER %, WER % (via jiwer), and Semantic Similarity % (via BAAI/bge-m3)
with identical NFKC/punctuation/whitespace normalization on both texts.

Usage:
    python pipeline/eval_transcript.py <video_id> [--url <youtube_url>]
"""

import argparse
import glob
import json
import math
import os
import re
import subprocess
import sys
import unicodedata

import jiwer
from sentence_transformers import SentenceTransformer

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)
sys.path.insert(0, PROJECT_ROOT)
from shared import config  # noqa: E402

EVAL_DIR = os.path.join(PROJECT_ROOT, "data", "eval")
LEGACY_TRANSCRIPTS_DIR = os.path.join(PROJECT_ROOT, "data", "transcripts")

_WHISPER_TOKEN_RE = re.compile(r"<\|[^|>]+\|>")
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_TIMESTAMP_RE = re.compile(r"^\d{2}:\d{2}:\d{2}\.\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}\.\d{3}")
_DEVANAGARI_RE = re.compile(r"[\u0900-\u097F]")
_LATIN_RE = re.compile(r"[A-Za-z]")


def find_transcript_path(video_id: str) -> str:
    """Resolve merged transcript JSON (legacy data/transcripts/ or data/videos/{id}/)."""
    legacy = os.path.join(LEGACY_TRANSCRIPTS_DIR, f"{video_id}.json")
    if os.path.exists(legacy):
        return legacy
    per_video = config.video_paths(video_id)["transcript"]
    if os.path.exists(per_video):
        return per_video
    raise FileNotFoundError(
        f"Merged transcript not found for {video_id} at {legacy} or {per_video}"
    )


def download_vtt_if_missing(video_id: str, url: str | None) -> tuple[str, str]:
    """
    Ensure a .vtt caption file exists in data/eval/{video_id}/.
    Returns (vtt_path, caption_type) where caption_type is 'manual' or 'auto'.
    """
    out_dir = os.path.join(EVAL_DIR, video_id)
    os.makedirs(out_dir, exist_ok=True)

    existing = sorted(glob.glob(os.path.join(out_dir, "*.vtt")))
    if not existing:
        target_url = url or f"https://www.youtube.com/watch?v={video_id}"
        out_tmpl = os.path.join(out_dir, "%(id)s.%(ext)s")
        cmd = [
            sys.executable, "-m", "yt_dlp",
            "--write-subs",
            "--write-auto-subs",
            "--sub-langs", "hi,en",
            "--skip-download",
            "--sub-format", "vtt",
            "--remote-components", "ejs:github",
            "-o", out_tmpl,
            target_url,
        ]
        subprocess.run(cmd, check=False)
        existing = sorted(glob.glob(os.path.join(out_dir, "*.vtt")))

    if not existing:
        raise FileNotFoundError(f"No .vtt captions found or downloaded in {out_dir}")

    # Prefer Hindi over English if both exist; yt-dlp names manual vs auto identically
    # unless we inspect the VTT header/cues (rolling <c> tags indicate auto-captions).
    chosen = next((p for p in existing if ".hi." in os.path.basename(p)), existing[0])
    with open(chosen, "r", encoding="utf-8", errors="replace") as f:
        raw_head = f.read(4096)
    caption_type = "auto" if "<c>" in raw_head or "align:start position:" in raw_head else "manual"
    return chosen, caption_type


def parse_vtt(vtt_path: str) -> str:
    """Strip VTT headers, timestamps, cue numbers, HTML/<c> tags, and rolling duplicates."""
    lines_out: list[str] = []
    seen_last = ""

    with open(vtt_path, "r", encoding="utf-8", errors="replace") as f:
        for raw in f:
            line = raw.strip()
            if not line:
                continue
            if line.startswith(("WEBVTT", "Kind:", "Language:", "NOTE")):
                continue
            if _TIMESTAMP_RE.match(line) or line.isdigit():
                continue
            clean = _HTML_TAG_RE.sub("", line).strip()
            if not clean:
                continue
            # Deduplicate consecutive identical or rolling-overlap lines
            if clean == seen_last:
                continue
            if seen_last and clean.startswith(seen_last):
                # Rolling caption extended the previous line: replace last
                if lines_out:
                    lines_out[-1] = clean
                else:
                    lines_out.append(clean)
            else:
                lines_out.append(clean)
            seen_last = clean

    return " ".join(lines_out)


def load_clipknot_text(transcript_path: str) -> str:
    """Join all segment texts and strip Whisper special tokens (<|...|>)."""
    with open(transcript_path, "r", encoding="utf-8") as f:
        data = json.load(f)
    joined = " ".join(seg.get("text", "") for seg in data.get("segments", []))
    return _WHISPER_TOKEN_RE.sub(" ", joined)


def normalize_text(text: str) -> str:
    """NFKC normalize, remove punctuation, collapse whitespace, lowercase ASCII."""
    text = unicodedata.normalize("NFKC", text)
    # Remove all Unicode punctuation characters (ASCII + Devanagari danda/double-danda)
    no_punct = "".join(
        " " if unicodedata.category(ch).startswith("P") else ch
        for ch in text
    )
    collapsed = " ".join(no_punct.split())
    # Lowercase only ASCII letters
    return "".join(ch.lower() if "A" <= ch <= "Z" else ch for ch in collapsed)


def dominant_script(text: str) -> str:
    dev = len(_DEVANAGARI_RE.findall(text))
    lat = len(_LATIN_RE.findall(text))
    if dev > lat:
        return "Devanagari"
    if lat > dev:
        return "Latin"
    return "Mixed/Other"


def cosine_similarity(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b))
    na = math.sqrt(sum(x * x for x in a))
    nb = math.sqrt(sum(y * y for y in b))
    return dot / (na * nb) if na and nb else 0.0


def evaluate(video_id: str, url: str | None = None) -> dict:
    transcript_path = find_transcript_path(video_id)
    vtt_path, caption_type = download_vtt_if_missing(video_id, url)

    ref_raw = parse_vtt(vtt_path)
    hyp_raw = load_clipknot_text(transcript_path)

    ref_norm = normalize_text(ref_raw)
    hyp_norm = normalize_text(hyp_raw)

    ref_script = dominant_script(ref_norm)
    hyp_script = dominant_script(hyp_norm)
    if ref_script != hyp_script:
        print(
            f"[WARNING] Script mismatch: YouTube={ref_script}, ClipKnot={hyp_script}. "
            "WER/CER are not meaningful across different scripts."
        )

    cer_pct = round(jiwer.cer(ref_norm, hyp_norm) * 100.0, 2)
    wer_pct = round(jiwer.wer(ref_norm, hyp_norm) * 100.0, 2)

    model = SentenceTransformer(config.MODEL_NAME)
    vecs = model.encode([ref_norm, hyp_norm], show_progress_bar=False)
    sem_sim_pct = round(cosine_similarity(vecs[0].tolist(), vecs[1].tolist()) * 100.0, 2)

    report = {
        "video_id": video_id,
        "caption_type": caption_type,
        "vtt_path": vtt_path,
        "transcript_path": transcript_path,
        "ref_script": ref_script,
        "hyp_script": hyp_script,
        "cer_pct": cer_pct,
        "wer_pct": wer_pct,
        "semantic_similarity_pct": sem_sim_pct,
        "ref_word_count": len(ref_norm.split()),
        "hyp_word_count": len(hyp_norm.split()),
        "ref_normalized": ref_norm,
        "hyp_normalized": hyp_norm,
    }

    report_path = os.path.join(EVAL_DIR, video_id, "report.json")
    with open(report_path, "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=2)

    print("\n=== Transcript Evaluation Summary ===")
    print(f"{'Video ID':<15} | {'Captions':<8} | {'CER %':>7} | {'WER %':>7} | {'SemSim %':>8} | {'Ref Words':>9} | {'Hyp Words':>9}")
    print("-" * 80)
    print(
        f"{video_id:<15} | {caption_type:<8} | {cer_pct:>6.2f}% | {wer_pct:>6.2f}% | "
        f"{sem_sim_pct:>7.2f}% | {report['ref_word_count']:>9} | {report['hyp_word_count']:>9}"
    )
    print(f"\nReport saved to: {report_path}")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Evaluate ClipKnot transcript against YouTube captions.")
    parser.add_argument("video_id", help="YouTube video ID (e.g. HK0ZkdwrNUM)")
    parser.add_argument("--url", default=None, help="Optional YouTube URL if captions are not downloaded yet")
    args = parser.parse_args()
    evaluate(args.video_id, args.url)
