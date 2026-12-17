"use client";

import { useState } from "react";
import { youtubeThumbnailUrl } from "../lib/format";

type ThumbnailProps = {
  videoId: string;
  title: string;
  className?: string;
};

export function Thumbnail({ videoId, title, className = "" }: ThumbnailProps) {
  const [failedId, setFailedId] = useState<string | null>(null);
  const validId = /^[\w-]{6,20}$/.test(videoId);

  if (failedId === videoId || !validId) {
    return (
      <div
        className={`thumb-fallback ${className}`}
        role="img"
        aria-label={`Thumbnail unavailable for ${title}`}
      >
        <span>{videoId || "VIDEO"}</span>
      </div>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={videoId}
      src={youtubeThumbnailUrl(videoId)}
      alt={title}
      className={className}
      loading="lazy"
      onError={() => setFailedId(videoId)}
    />
  );
}
