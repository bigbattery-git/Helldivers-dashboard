import { cacheLife, cacheTag } from "next/cache";
import type { Prisma } from "@/generated/prisma/client";
import { withSlow, type RunResults } from "@/lib/collect/groups";
import { getDb } from "@/lib/db";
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

// Last finished collection run (F-05-1, D-05). "live" for the home page, which refreshes every
// minute; "slow" for /news and /stats, which only refresh with the slow group (SRS v7 P-05).
export async function getLastCollection(
  scope: "live" | "slow" = "live",
): Promise<LastCollection | null> {
  "use cache";
  cacheLife(LIFE);
  cacheTag(scope === "live" ? "collection" : "collection-slow");
  if (isBuildPhase()) return null;
  const db = getDb();
  const last = (where: Prisma.CollectionRunWhereInput) =>
    db.collectionRun.findFirst({
      where: { finishedAt: { not: null }, ...where },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, results: true, slowSlot: true },
    });
  const run = await last({});
  if (!run) return null;
  // A minute run skips the slow sources: their state comes from the last run that tried them.
  const lastSlow = run.slowSlot ? run : await last({ slowSlot: { not: null } });
  const results = withSlow(
    run.results as RunResults,
    lastSlow?.results as RunResults | undefined,
  );
  const keys = Object.keys(results);
  // Runs keep finishing while Arrowhead and the mirror fail, so the run time alone hides old data.
  const dataRun =
    results.status?.status === "ok"
      ? run
      : await db.collectionRun.findFirst({
          where: { results: { path: ["status", "status"], equals: "ok" } },
          orderBy: { startedAt: "desc" },
          select: { startedAt: true },
        });
  return {
    startedAt: run.startedAt.toISOString(),
    dataAt: dataRun?.startedAt.toISOString() ?? null,
    failed: keys.filter((k) => results[k]?.status === "error"),
    fallback: keys.filter((k) => results[k]?.fallback === true),
  };
}
