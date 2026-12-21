import { HOUR_MS, SLOT_MS } from "@/lib/collect/util";
import { cacheLife, cacheTag } from "next/cache";
import { getDb } from "@/lib/db";
import { isBuildPhase, LIFE } from "./cache";

export type PlayerPoint = { slot: string; players: number };

// Steam concurrent players per 15-minute slot for the last `hours` (F-04-1).
// Hour buckets for 7d/30d are made by src/lib/hd/series.ts (F-04-5).
export async function getPlayerSeries(hours: number): Promise<PlayerPoint[]> {
  "use cache";
  cacheLife(LIFE);
  cacheTag("stats");
  if (isBuildPhase()) return [];
  const db = getDb();
  const last = await db.globalSnapshot.findFirst({ orderBy: { slot: "desc" } });
  if (!last) return [];
  const rows = await db.globalSnapshot.findMany({
    where: { slot: { gt: new Date(last.slot.getTime() - hours * HOUR_MS) } },
    orderBy: { slot: "asc" },
  });
  return rows.map((r) => ({
    slot: r.slot.toISOString(),
    players: r.steamPlayers,
  }));
}

// Minute rows are thinned by the daily retention once 48 hours old, so up to 72 hours can still
// be dense (48 h + one day between retention runs).
const DENSE_MS = 72 * HOUR_MS;

export type OwnerPlayers = { slot: string; owner: number; players: number };

// Players per planet owner for the last `hours`, one slot per 15-minute window, for faction
// shares (F-04-3). Like every chart, the other minute rows are left out (SRS v7 P-07). Tagged "stats", not "war": the
// stats page refreshes with the slow group, and this 30-day read must not rerun every minute (P-05).
export async function getOwnerPlayers(hours: number): Promise<OwnerPlayers[]> {
  "use cache";
  cacheLife(LIFE);
  cacheTag("stats");
  if (isBuildPhase()) return [];
  const db = getDb();
  const last = await db.planetSnapshot.findFirst({
    orderBy: { slot: "desc" },
    select: { slot: true },
  });
  if (!last) return [];
  const from = new Date(last.slot.getTime() - hours * HOUR_MS);
  // One slot per 15-minute window (SRS v7 P-07). Older than DENSE_MS the daily retention has
  // already left only the window's first slot, so only the newer part needs the per-window
  // min(slot), which reads every planet row. The split is on a window boundary, so no window
  // is counted twice. Epoch seconds, not extract(minute): independent of the session time zone.
  // sum() is bigint.
  const dense = new Date(
    Math.max(
      from.getTime(),
      Math.floor((last.slot.getTime() - DENSE_MS) / SLOT_MS) * SLOT_MS,
    ),
  );
  const rows = await db.$queryRaw<
    { slot: Date; owner: number; players: bigint | null }[]
  >`
    with firsts as (
      select min(slot) as slot
      from planet_snapshot
      where slot >= ${dense}
      group by extract(epoch from slot)::bigint / ${SLOT_MS / 1000}
    )
    select slot, owner, sum(players) as players
    from planet_snapshot
    where slot > ${from} and slot < ${dense}
    group by slot, owner
    union all
    select p.slot, p.owner, sum(p.players) as players
    from planet_snapshot p
    join firsts f on f.slot = p.slot
    where p.slot > ${from}
    group by p.slot, p.owner`;
  return rows.map((r) => ({
    slot: r.slot.toISOString(),
    owner: r.owner,
    players: Number(r.players ?? 0),
  }));
}

export type WarStatsPair = {
  latest: { slot: string; stats: Record<string, unknown> };
  before: { slot: string; stats: Record<string, unknown> };
};

// The newest war-stats snapshot and the one closest to a day earlier (F-04-4).
// Falls back to the oldest snapshot while less than a day has been collected.
export async function getWarStatsPair(): Promise<WarStatsPair | null> {
  "use cache";
  cacheLife(LIFE);
  cacheTag("stats");
  if (isBuildPhase()) return null;
  const db = getDb();
  const latest = await db.warStatsSnapshot.findFirst({
    orderBy: { slot: "desc" },
  });
  if (!latest) return null;
  const dayAgo = new Date(latest.slot.getTime() - 24 * HOUR_MS);
  const before =
    (await db.warStatsSnapshot.findFirst({
      where: { slot: { lte: dayAgo } },
      orderBy: { slot: "desc" },
    })) ?? (await db.warStatsSnapshot.findFirst({ orderBy: { slot: "asc" } }));
  if (!before || before.slot.getTime() === latest.slot.getTime()) return null;
  const pick = (s: typeof latest) => ({
    slot: s.slot.toISOString(),
    stats: s.galaxyStats as Record<string, unknown>,
  });
  return { latest: pick(latest), before: pick(before) };
}
