import { PHASE_PRODUCTION_BUILD } from "next/constants";

// Cache tags the collector revalidates after every run (SRS v4 §3).
export const TAGS = [
  "war",
  "assignment",
  "news",
  "stats",
  "collection",
] as const;

// 15 minutes like the collector; tags refresh sooner, this is the safety net (Q-02).
export const LIFE = { stale: 300, revalidate: 900, expire: 86_400 };

// Builds (CI, local, Docker image) prerender without a database and bake an empty shell;
// the first collect after the container starts expires the tags and fills it (ADR 0007).
export const isBuildPhase = () =>
  process.env.NEXT_PHASE === PHASE_PRODUCTION_BUILD;
