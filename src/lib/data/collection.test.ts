import { describe, expect, it, vi } from "vitest";
import { getLastCollection } from "./collection";

vi.mock("next/cache", () => ({ cacheLife: () => {}, cacheTag: () => {} }));

const findFirst = vi.fn();
vi.mock("@/lib/db", () => ({
  getDb: () => ({ collectionRun: { findFirst } }),
}));

describe("getLastCollection", () => {
  it("counts the delay from the last run whose Status succeeded (F-05-1)", async () => {
    findFirst
      .mockResolvedValueOnce({
        startedAt: new Date("2026-10-30T09:00:00Z"),
        results: { status: { status: "error" }, steamNews: { status: "ok" } },
        slowSlot: new Date("2026-10-30T09:00:00Z"),
      })
      .mockResolvedValueOnce({ startedAt: new Date("2026-10-30T07:30:00Z") });
    expect(await getLastCollection()).toMatchObject({
      startedAt: "2026-10-30T09:00:00.000Z",
      dataAt: "2026-10-30T07:30:00.000Z",
      failed: ["status"],
    });
  });

  it("keeps a slow source's failure from the window's slow run on minute runs (SRS v7)", async () => {
    findFirst
      .mockResolvedValueOnce({
        startedAt: new Date("2026-10-30T09:07:02Z"),
        results: {
          status: { status: "ok" },
          newsFeed: {
            status: "skipped",
            reason: "slow group already tried this window",
          },
        },
        slowSlot: null,
      })
      .mockResolvedValueOnce({
        startedAt: new Date("2026-10-30T09:00:02Z"),
        results: {
          status: { status: "ok" },
          newsFeed: { status: "error" },
          steamNews: { status: "ok", fallback: true },
        },
        slowSlot: new Date("2026-10-30T09:00:00Z"),
      });
    expect(await getLastCollection()).toMatchObject({
      startedAt: "2026-10-30T09:07:02.000Z",
      dataAt: "2026-10-30T09:07:02.000Z",
      failed: ["newsFeed"],
      fallback: ["steamNews"],
    });
  });
});
