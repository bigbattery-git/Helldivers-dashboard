import type { PrismaClient } from "@/generated/prisma/client";

// Collection groups (SRS v7 P-03). The host cron calls every minute: the war state and major
// orders are collected on every call, the rest once per 15-minute window.

// Sources only the first run of each 15-minute window calls. Translation is not one of them (P-10).
export const SLOW_SOURCES = [
  "newsFeed",
  "warStats",
  "x",
  "xDeleted",
  "steamPlayers",
  "steamNews",
] as const;

// Reason recorded for a slow source in a run that left it to the window's slow run.
export const SLOW_DONE = "slow group already tried this window";

export type RunResults = Record<
  string,
  | { status?: string; reason?: string; fallback?: boolean; partial?: boolean }
  | undefined
>;

const deferred = (r: RunResults[string]) =>
  r?.status === "skipped" && r.reason === SLOW_DONE;

// The latest run's results, with each slow source taken from the last run that tried it.
// A fast run skips them, so on its own it would hide a slow failure after one minute and
// lose the state the next slow run depends on (transient errors).
export function withSlow(
  latest: RunResults | undefined,
  lastSlow: RunResults | undefined,
): RunResults {
  const out: RunResults = { ...latest };
  for (const [name, r] of Object.entries(lastSlow ?? {}))
    if (!(name in out) || deferred(out[name])) out[name] = r;
  return out;
}

// The last finished run, with its slow sources taken from the last run that tried them.
export async function lastRun(db: PrismaClient) {
  const last = (slow: boolean) =>
    db.collectionRun.findFirst({
      where: {
        finishedAt: { not: null },
        ...(slow ? { slowSlot: { not: null } } : {}),
      },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, results: true, slowSlot: true },
    });
  const run = await last(false);
  if (!run) return null;
  const lastSlow = run.slowSlot ? run : await last(true);
  return {
    startedAt: run.startedAt,
    results: withSlow(
      run.results as RunResults,
      lastSlow?.results as RunResults | undefined,
    ),
  };
}
