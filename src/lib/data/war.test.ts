import { describe, expect, it, vi } from "vitest";
import { getWarOverview } from "./war";

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const slot = new Date("2026-10-30T09:00:00Z");
const hourAgo = new Date("2026-10-30T08:00:00Z");
// Newest snapshot at least an hour old; the collector may have missed 08:00.
let baseline: Date | null = hourAgo;

const planet = (index: number) => ({
  index,
  nameEn: `P${index}`,
  nameKo: null,
  sector: null,
  maxHealth: 1_000_000,
  disabled: false,
  positionX: 0,
  positionY: 0,
});
const snap = (planetIndex: number, eventHealth: number | null) => ({
  planetIndex,
  owner: 1,
  health: 1_000_000,
  players: 100,
  eventHealth,
});
// Planet 1: defense started 15 minutes ago. Planet 2: defense running for two hours.
// Planet 3: defense that started 12 s after the slot (the minute run saw its event health).
// Campaign ids are 100 + planet index; campaign 99 is an older defense of planet 3 (DATA-1).
const event = (
  planetIndex: number,
  startedAt: string,
  campaignId = 100 + planetIndex,
) => ({
  planetIndex,
  campaignId,
  race: 2,
  maxHealth: 100,
  startedAt: new Date(startedAt),
  expiresAt: new Date("2026-10-31T00:00:00Z"),
});

const db = {
  planetSnapshot: {
    findFirst: async ({ where }: { where?: { slot: { lte: Date } } }) =>
      where
        ? baseline && baseline <= where.slot.lte
          ? { slot: baseline }
          : null
        : { slot },
    findMany: async ({ where }: { where: { slot: Date } }) =>
      where.slot.getTime() === slot.getTime()
        ? [snap(1, 75), snap(2, 75), snap(3, 100)]
        : [snap(1, null), snap(2, 100), snap(3, null)],
  },
  war: { findFirst: async () => ({ startedAt: hourAgo }) },
  planet: { findMany: async () => [planet(1), planet(2), planet(3)] },
  campaign: {
    findMany: async () =>
      [1, 2, 3].map((planetIndex) => ({ id: 100 + planetIndex, planetIndex })),
  },
  planetEvent: {
    findMany: async ({ where }: { where: { campaignId: { in: number[] } } }) =>
      [
        event(1, "2026-10-30T08:45:00Z"),
        event(2, "2026-10-30T07:00:00Z"),
        event(3, "2026-10-30T09:00:12Z"),
        event(3, "2026-10-29T09:00:00Z", 99),
      ].filter((e) => where.campaignId.in.includes(e.campaignId)),
  },
  planetEffect: { findMany: async () => [] },
};
vi.mock("@/lib/db", () => ({ getDb: () => db }));

describe("getWarOverview", () => {
  it("gives no defense pace without an hour-old record of the same defense", async () => {
    const fronts = (await getWarOverview())!.fronts;
    expect(fronts.map((f) => [f.index, f.progress, f.perHour])).toEqual([
      [1, 0.25, null],
      [2, 0.25, 0.25],
      [3, 0, null],
    ]);
  });

  it("shows a defense from its first minute, with its own campaign's event", async () => {
    const third = (await getWarOverview())!.fronts[2];
    expect(third.faction).toBe(2);
    expect(third.defense?.startedAt).toBe("2026-10-30T09:00:12.000Z");
  });

  it("uses the newest snapshot before an hour ago when that minute is missing", async () => {
    // 10 minutes over an hour: the same 0.25 change is spread over 70 minutes.
    baseline = new Date("2026-10-30T07:50:00Z");
    const fronts = (await getWarOverview())!.fronts;
    expect(fronts.map((f) => [f.index, f.perHour])).toEqual([
      [1, null],
      [2, 0.25 / (70 / 60)],
      [3, null],
    ]);
  });

  it("gives no pace without a snapshot in the hour-old window", async () => {
    baseline = null;
    const fronts = (await getWarOverview())!.fronts;
    expect(fronts.map((f) => f.perHour)).toEqual([null, null, null]);
    baseline = hourAgo;
  });
});
