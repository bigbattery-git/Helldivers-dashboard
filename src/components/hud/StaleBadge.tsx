"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LastCollection } from "@/lib/data/collection";
import {
  type Cadence,
  LIVE,
  msToNextCheck,
  shouldRefresh,
} from "@/lib/hd/refresh";

const STALE_MS = 30 * 60_000;

// The cached page is frozen at render time, so the delay is judged in the browser (F-05-1).
// The same minute check pulls the new render once a collection should have landed (SRS v6, v7 P-06):
// every minute on the home page, once per 15-minute window on the others, less often while the
// collector is down. Delay counts from the last war-state data (`dataAt`), the refresh from the last run (`startedAt`).
export function StaleBadge({
  last,
  cadence = LIVE,
}: {
  last: LastCollection | null;
  cadence?: Cadence;
}) {
  const router = useRouter();
  const [stale, setStale] = useState(false);
  const lastRefreshAt = useRef<number | null>(null);
  const startedAt = last?.startedAt ?? null;
  const dataAt = last?.dataAt ?? null;
  // A server page passes `cadence` as a new object on every render (each refresh), so the effect
  // depends on its numbers; depending on the object re-ran it, and its immediate check refreshed
  // again, in a loop (UI-C1).
  const { period, offset } = cadence;
  useEffect(() => {
    const cadence = { period, offset };
    const check = () => {
      const now = Date.now();
      setStale(!dataAt || now - new Date(dataAt).getTime() > STALE_MS);
      // Hidden tabs skip; showing the tab runs this check again (A-02).
      if (
        !document.hidden &&
        shouldRefresh(startedAt, now, cadence, lastRefreshAt.current)
      ) {
        lastRefreshAt.current = now;
        router.refresh();
      }
    };
    let timer: ReturnType<typeof setTimeout>;
    // Each check lands at the cadence's second of the minute (P-06).
    const tick = () => {
      check();
      // A few seconds of jitter, so open tabs do not all ask in the same second.
      timer = setTimeout(
        tick,
        msToNextCheck(Date.now(), cadence) + Math.random() * 5_000,
      );
    };
    tick();
    document.addEventListener("visibilitychange", check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [startedAt, dataAt, period, offset, router]);
  if (!stale) return null;
  return (
    <span className="inline-flex items-center gap-1 border border-line px-1.5 py-0.5 font-mono text-[11px] tracking-[1px] text-strong">
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        width="12"
        height="12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
      >
        <path d="M8 1.5 15 14H1L8 1.5Z" />
        <path d="M8 6v3.5M8 11.5v.5" />
      </svg>
      데이터 지연
    </span>
  );
}
