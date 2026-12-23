import { CLOCK_SKEW_MS, MINUTE_MS, SLOT_MS } from "@/lib/collect/util";

// When an open tab pulls a new render (SRS v6 A-01, redefined by SRS v7 P-06).
export type Cadence = {
  // How often the page's data changes: every run for the home page, the slow group for the rest.
  period: number;
  // After a run starts: collection, warm-up wait and render are done by then, with clock skew room.
  offset: number;
};

// Home: the war state is collected every minute; a fast run takes a few seconds, the warm-up waits 3 s.
export const LIVE: Cadence = { period: MINUTE_MS, offset: 30_000 };
// News and stats: once per 15-minute window (the first run of it).
export const SLOW: Cadence = { period: SLOT_MS, offset: 2 * MINUTE_MS };

// Collector down: a visible tab asks at most this often instead of every minute.
export const STALL_RETRY = 5 * MINUTE_MS;
// Never twice within this, whatever runs the check (UI-C1). Below a minute less the 0-5 s
// jitter, so the regular minute check still refreshes.
export const MIN_REFRESH_MS = 30_000;

// Start of the newest run that should be on screen by `now`. Taken from `now - offset`, so the
// answer does not depend on where in the minute the tab's timer happens to fire.
export const due = (now: number, { period, offset }: Cadence) =>
  Math.floor((now - offset) / period) * period;

// Wait until the next check: every minute at the cadence's offset into the minute (:30 for the
// home page), so a run is picked up right when it is due, not up to a minute later depending on
// when the tab was opened.
export function msToNextCheck(now: number, { offset }: Cadence) {
  const into = (((now - offset) % MINUTE_MS) + MINUTE_MS) % MINUTE_MS;
  return MINUTE_MS - into;
}

// True when the page shows an older run than the one that should have landed (A-01).
// A run that started a few seconds before the slot (lagging app clock) counts for that slot,
// as slotOf does; otherwise a slow page would refresh every minute for the whole window.
export function behind(startedAt: string | null, now: number, c: Cadence) {
  return !startedAt || Date.parse(startedAt) + CLOCK_SKEW_MS < due(now, c);
}

// Whether the tab should call router.refresh() now. While the page is more than a few runs
// behind (the collector is down, so a refresh brings the same data), it retries every
// STALL_RETRY instead of every minute (P-06). Never more often than MIN_REFRESH_MS.
export function shouldRefresh(
  startedAt: string | null,
  now: number,
  c: Cadence,
  lastRefreshAt: number | null,
) {
  if (!behind(startedAt, now, c)) return false;
  if (lastRefreshAt === null) return true;
  const stalled =
    !startedAt || due(now, c) - Date.parse(startedAt) > c.period + STALL_RETRY;
  return now - lastRefreshAt >= (stalled ? STALL_RETRY : MIN_REFRESH_MS);
}
