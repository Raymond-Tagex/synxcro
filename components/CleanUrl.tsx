"use client";

import { useEffect } from "react";

/** Once a one-off message has been shown, drop it from the address bar so a refresh gives a clean page. */
export function CleanUrl({ keep = [] }: { keep?: string[] }) {
  useEffect(() => {
    const url = new URL(window.location.href);
    let changed = false;
    for (const key of Array.from(url.searchParams.keys())) {
      if (!keep.includes(key)) {
        url.searchParams.delete(key);
        changed = true;
      }
    }
    if (changed) window.history.replaceState(null, "", url.pathname + (url.search || ""));
  }, [keep]);
  return null;
}
