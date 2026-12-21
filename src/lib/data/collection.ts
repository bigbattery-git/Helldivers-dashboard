import { cacheLife, cacheTag } from "next/cache";
import { lastRun } from "@/lib/collect/groups";
import { getDb } from "@/lib/db";
import { type Cadence, LIVE } from "@/lib/hd/refresh";
import { isBuildPhase, LIFE } from "./cache";

export type LastCollection = {
  // ISO strings: they cross into client components (stale badge).
  startedAt: string;
  // Start of the last run whose Status (war state) succeeded; the stale badge counts from it (F-05-1).
  dataAt: string | null;
  // Sources that failed in that run, for the header status (F-05-1).
  failed: string[];
  // Sources served by the community mirror in that run (F-05-2).
  fallback: string[];
};

// Last finished collection run (F-05-1, D-05). LIVE for the home page, which refreshes every
// minute; SLOW for /news and /stats, which only refresh with the slow group (SRS v7 P-05).
export async function getLastCollection(
  cadence: Cadence = LIVE,
): Promise<LastCollection | null> {
  "use cache";
  cacheLife(LIFE);
  cacheTag(cadence.period === LIVE.period ? "collection" : "collection-slow");
  if (isBuildPhase()) return null;
  const db = getDb();
  // A minute run skips the slow sources: their state comes from the last run that tried them.
  const last = await lastRun(db);
  if (!last) return null;
  const { results } = last;
  const keys = Object.keys(results);
  // Runs keep finishing while Arrowhead and the mirror fail, so the run time alone hides old data.
  const dataRun =
    results.status?.status === "ok"
      ? last
      : await db.collectionRun.findFirst({
          where: { results: { path: ["status", "status"], equals: "ok" } },
          orderBy: { startedAt: "desc" },
          select: { startedAt: true },
        });
  return {
    startedAt: last.startedAt.toISOString(),
    dataAt: dataRun?.startedAt.toISOString() ?? null,
    failed: keys.filter((k) => results[k]?.status === "error"),
    fallback: keys.filter((k) => results[k]?.fallback === true),
  };
}
