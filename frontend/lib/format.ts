export function youtubeThumbnailUrl(videoId: string): string {
  return `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/hqdefault.jpg`;
}

export function formatDuration(startS: number, endS: number): string {
  const diff = Math.max(1, Math.round(endS - startS));
  if (diff < 60) return `${diff}s clip`;
  const m = Math.floor(diff / 60);
  const s = diff % 60;
  return s > 0 ? `${m}m ${s}s clip` : `${m}m clip`;
}

export type RelevanceTier = {
  label: string;
  tone: "strong" | "good" | "related";
};

export function getRelevanceTier(score: number): RelevanceTier {
  if (score >= 0.58) return { label: "Strong match", tone: "strong" };
  if (score >= 0.45) return { label: "Good match", tone: "good" };
  return { label: "Related", tone: "related" };
}
