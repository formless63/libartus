/**
 * A single cover thumbnail. Routes through the {@link CoverCache} when one is
 * supplied (SPEC §8: covers come from the image-cache layer, never re-hotlinked)
 * and otherwise paints a deterministic placeholder tile derived from the title —
 * which is also what side-loaded/seeded books without a stored cover show.
 */

import { useEffect, useState } from "react";
import type { CoverCache } from "../covers/coverCache.js";
import type { LibraryItem } from "./types.js";

/** Stable pastel-ish hue from a string, so a given title always looks the same. */
function hueFor(text: string): number {
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 31 + text.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) % 360;
}

export interface CoverImageProps {
  readonly item: LibraryItem;
  readonly cache?: CoverCache;
}

export function CoverImage({ item, cache }: CoverImageProps) {
  const [url, setUrl] = useState<string | undefined>();

  useEffect(() => {
    // Only touch the cache when both a cache and a stored cover key exist. The
    // blob is turned into an object URL for <img>; revoked on cleanup so we do
    // not leak. A miss simply leaves the placeholder in place.
    if (!cache || !item.coverPath) {
      setUrl(undefined);
      return;
    }
    let objectUrl: string | undefined;
    let cancelled = false;
    void cache.get(item.id).then((blob) => {
      if (cancelled || !blob) return;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [cache, item.id, item.coverPath]);

  if (url) {
    return (
      <img
        src={url}
        alt=""
        className="h-full w-full rounded object-cover"
        draggable={false}
      />
    );
  }

  const hue = hueFor(item.title);
  return (
    <div
      aria-hidden="true"
      className="flex h-full w-full items-center justify-center rounded p-2 text-center text-xs font-medium"
      style={{
        background: `hsl(${hue} 45% 88%)`,
        color: `hsl(${hue} 55% 25%)`,
      }}
    >
      <span className="line-clamp-4">{item.title}</span>
    </div>
  );
}
