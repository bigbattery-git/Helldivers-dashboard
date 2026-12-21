import { PHASE_PRODUCTION_BUILD } from "next/constants";

// Cache tags the collector revalidates (SRS v4 §3, SRS v7 P-05). Every run (each minute) expires
// the live tags; a run that took the slow group expires the rest too. `/news` and `/stats` read
// only slow tags, so they re-render once per 15-minute window, not every minute.
export const LIVE_TAGS = ["war", "assignment", "collection"] as const;
export const SLOW_TAGS = ["news", "stats", "collection-slow"] as const;

// Tags to expire and pages to warm after a run: the home page shows the live war state,
// /news and /stats only change with the slow group.
export const refreshTargets = (slow: boolean) => ({
  tags: slow ? [...LIVE_TAGS, ...SLOW_TAGS] : [...LIVE_TAGS],
  paths: slow ? ["/", "/news", "/stats"] : ["/"],
});

// Safety net only: the collector expires the tags itself (Q-02).
export const LIFE = { stale: 300, revalidate: 900, expire: 86_400 };

// Builds (CI, local, Docker image) prerender without a database and bake an empty shell;
// the first collect after the container starts expires the tags and fills it (ADR 0007).
export const isBuildPhase = () =>
  process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
