import * as Sentry from "@sentry/nextjs";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@/generated/prisma/client";
import {
  collectAssignments,
  collectNewsFeed,
  collectStatus,
  collectWarInfo,
  collectWarStats,
} from "./arrowhead";
import { DEADLINE_MS, runCollection } from "./run";
import { SLOW_DONE } from "./groups";
import { collectSteamNews, collectSteamPlayers } from "./steam";
import { pendingTranslations, translateItems } from "./translate";
import { SourceError } from "./util";
import { checkDeletedX, collectX } from "./x";

vi.mock("@sentry/nextjs", () => ({
  captureException: vi.fn(),
  flush: vi.fn(async () => true),
}));
vi.mock("./arrowhead", () => ({
  collectWarInfo: vi.fn(async () => ({})),
  collectStatus: vi.fn(async () => ({})),
  collectAssignments: vi.fn(async () => ({})),
  collectNewsFeed: vi.fn(async () => ({})),
  collectWarStats: vi.fn(async () => ({})),
  newMirror: () => ({ primaryDown: false, mirrorDown: false }),
}));
vi.mock("./steam", () => ({
  collectSteamPlayers: vi.fn(async () => ({})),
  collectSteamNews: vi.fn(async () => ({})),
}));
vi.mock("./x", () => ({
  collectX: vi.fn(async () => ({})),
  checkDeletedX: vi.fn(async () => ({})),
}));
vi.mock("./translate", () => ({
  TIMEOUT_MS: 15_000,
  // One pending item unless a test says otherwise.
  pendingTranslations: vi.fn(async () => [{ texts: ["x"] }]),
  translateItems: vi.fn(async () => ({})),
}));

const now = new Date("2026-10-27T04:00:00Z");
const quarter = new Date("2026-10-27T04:00:00Z");

// Fresh war info and stats, so the daily and hourly steps are skipped.
// `running`: unfinished runs; `slowTaken`: runs that took this window's slow group;
// `raced`: another run inserts the window's slow_slot first (unique violation);
// `lastTried`: translate result of the last run that called Gemini, and when it started.
function fakeDb(
  update = vi.fn<(arg: unknown) => Promise<unknown>>(async () => ({})),
  {
    running = 0,
    slowTaken = 0,
    raced = false,
    lastTried = { status: "ok" },
    lastTriedAt = new Date("2026-10-27T03:00:00Z"),
  }: {
    running?: number;
    slowTaken?: number;
    raced?: boolean;
    lastTried?: { status: string; partial?: boolean };
    lastTriedAt?: Date;
  } = {},
) {
  const db = {
    collectionRun: {
      create: vi.fn(async ({ data }: { data: { slowSlot: Date | null } }) => {
        if (raced && data.slowSlot)
          throw Object.assign(new Error("unique"), { code: "P2002" });
        return { id: BigInt(1) };
      }),
      count: vi.fn(async ({ where }: { where: { slowSlot?: Date } }) =>
        where.slowSlot ? slowTaken : running,
      ),
      update,
      findFirst: vi.fn(
        async (args?: {
          where?: { OR?: unknown };
        }): Promise<{ results: unknown; startedAt?: Date } | null> =>
          args?.where?.OR
            ? { startedAt: lastTriedAt, results: { translate: lastTried } }
            : { results: { status: { status: "ok" } } },
      ),
    },
    war: {
      findFirst: vi.fn(
        async (): Promise<{
          id: number;
          infoUpdatedAt: Date;
          timeOffsetSec: number;
        } | null> => ({ id: 801, infoUpdatedAt: now, timeOffsetSec: 0 }),
      ),
    },
    planet: { count: vi.fn(async () => 273) },
    warStatsSnapshot: {
      findFirst: vi.fn(async (): Promise<{ slot: Date } | null> => ({
        slot: now,
      })),
    },
  };
  return { db, client: db as unknown as PrismaClient };
}

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllEnvs();
});

describe("optional sources (F-03-6, ADR 0006)", () => {
  it("skips X and translation without their keys", async () => {
    vi.stubEnv("X_BEARER_TOKEN", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    const { results } = await runCollection(fakeDb().client, now);
    expect(results.x).toEqual({ status: "skipped", reason: "no token" });
    expect(results.translate).toEqual({ status: "skipped", reason: "no key" });
    expect(collectX).not.toHaveBeenCalled();
    expect(translateItems).not.toHaveBeenCalled();
  });

  it("keeps the other sources and still translates when X fails", async () => {
    vi.stubEnv("X_BEARER_TOKEN", "t");
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(collectX).mockRejectedValueOnce(new Error("HTTP 402"));
    const { results } = await runCollection(fakeDb().client, now);
    expect(results.x).toMatchObject({ status: "error" });
    expect(results.status).toMatchObject({ status: "ok" });
    expect(results.steamNews).toMatchObject({ status: "ok" });
    expect(results.translate).toMatchObject({ status: "ok" });
  });

  it("translates one item alone after a failed batch", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const { client } = fakeDb(undefined, { lastTried: { status: "error" } });
    await runCollection(client, now);
    expect(translateItems).toHaveBeenCalledWith(
      client,
      expect.anything(),
      true,
    );
  });

  it("skips translation when the Gemini call would outlast the deadline", async () => {
    vi.useFakeTimers();
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(collectStatus).mockReturnValueOnce(
      new Promise((resolve) => setTimeout(() => resolve({} as never), 25_000)),
    );
    const done = runCollection(fakeDb().client, now);
    await vi.advanceTimersByTimeAsync(25_000);
    const { results } = await done;
    expect(results.translate).toEqual({ status: "skipped", reason: "no time" });
    expect(translateItems).not.toHaveBeenCalled();
  });

  it("checks X deletions once a day", async () => {
    vi.stubEnv("X_BEARER_TOKEN", "t");
    const { db, client } = fakeDb();
    // previous run and previous slow run, then no deletion check in the last 24 hours
    db.collectionRun.findFirst
      .mockResolvedValueOnce({ results: {} })
      .mockResolvedValueOnce({ results: {} })
      .mockResolvedValueOnce(null);
    expect((await runCollection(client, now)).results.xDeleted).toMatchObject({
      status: "ok",
    });
    expect(checkDeletedX).toHaveBeenCalledOnce();

    const again = await runCollection(client, now);
    expect(again.results.xDeleted).toEqual({ status: "skipped" });
    expect(checkDeletedX).toHaveBeenCalledOnce();
  });
});

describe("runCollection", () => {
  it("records a failing source and keeps the others (D-08)", async () => {
    vi.mocked(collectSteamNews).mockRejectedValueOnce(new Error("boom"));
    const { results } = await runCollection(fakeDb().client, now);
    expect(results.steamNews).toMatchObject({ status: "error" });
    expect(results.status).toMatchObject({ status: "ok" });
    expect(results.warInfo).toEqual({ status: "skipped" });
  });

  it("closes the run at the deadline when a source hangs", async () => {
    vi.useFakeTimers();
    vi.mocked(collectSteamNews).mockReturnValueOnce(new Promise(() => {}));
    const { db, client } = fakeDb();
    const done = runCollection(client, now);
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    const { results } = await done;
    expect(results.deadline).toMatchObject({ status: "error" });
    expect(results.status).toMatchObject({ status: "ok" });
    expect(db.collectionRun.update).toHaveBeenCalledOnce();
    expect(db.collectionRun.update).toHaveBeenLastCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ finishedAt: expect.any(Date) }),
      }),
    );
    expect(Sentry.flush).toHaveBeenCalledOnce();
  });

  it("starts no step after the deadline closed the run", async () => {
    vi.useFakeTimers();
    vi.mocked(collectStatus).mockReturnValueOnce(
      new Promise((resolve) =>
        setTimeout(() => resolve({} as never), DEADLINE_MS + 5_000),
      ),
    );
    const done = runCollection(fakeDb().client, now);
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    await done;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(collectAssignments).not.toHaveBeenCalled();
    expect(collectNewsFeed).not.toHaveBeenCalled();
  });

  it("rechecks the war after the last run's Status failed", async () => {
    const { db, client } = fakeDb();
    db.collectionRun.findFirst.mockResolvedValueOnce({
      results: { status: { status: "error" } },
    });
    const { results } = await runCollection(client, now);
    expect(collectWarInfo).toHaveBeenCalledOnce();
    expect(results.warInfo).toMatchObject({ status: "ok" });
  });

  it("skips the Arrowhead sources with a reason when no war is stored", async () => {
    const { db, client } = fakeDb();
    db.war.findFirst.mockResolvedValue(null);
    const { results } = await runCollection(client, now);
    for (const name of ["status", "assignment", "newsFeed", "warStats"])
      expect(results[name]).toEqual({
        status: "skipped",
        reason: "no war row",
      });
    expect(collectStatus).not.toHaveBeenCalled();
  });

  it("collects war stats again after an hour", async () => {
    const { db, client } = fakeDb();
    db.warStatsSnapshot.findFirst.mockResolvedValueOnce({
      slot: new Date(now.getTime() - 60 * 60_000),
    });
    const { results } = await runCollection(client, now);
    expect(collectWarStats).toHaveBeenCalledOnce();
    expect(results.warStats).toMatchObject({ status: "ok" });
  });

  it("skips war stats within the hour", async () => {
    const { results } = await runCollection(fakeDb().client, now);
    expect(results.warStats).toEqual({ status: "skipped" });
  });

  describe("Sentry reports", () => {
    const outage = () => new SourceError("HTTP 503 x", "http", { status: 503 });

    it("does not report a first transient failure", async () => {
      vi.mocked(collectSteamNews).mockRejectedValueOnce(outage());
      const { results } = await runCollection(fakeDb().client, now);
      expect(results.steamNews).toMatchObject({ status: "error" });
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });

    it("reports a transient failure that repeats", async () => {
      const { db, client } = fakeDb();
      db.collectionRun.findFirst.mockResolvedValueOnce({
        results: { steamNews: { status: "error" } },
      });
      vi.mocked(collectSteamNews).mockRejectedValueOnce(outage());
      await runCollection(client, now);
      expect(Sentry.captureException).toHaveBeenCalledOnce();
    });

    it("always reports non-transient errors", async () => {
      vi.mocked(collectSteamNews).mockRejectedValueOnce(
        new SourceError("bad shape", "validation"),
      );
      vi.mocked(collectStatus).mockRejectedValueOnce(
        new SourceError("HTTP 404 x", "http", { status: 404 }),
      );
      await runCollection(fakeDb().client, now);
      expect(Sentry.captureException).toHaveBeenCalledTimes(2);
    });
  });

  it("still flushes Sentry when closing the run fails", async () => {
    const update = vi.fn(async (arg: unknown) => {
      if ("finishedAt" in (arg as { data: object }).data)
        throw new Error("db down");
      return {};
    });
    await expect(runCollection(fakeDb(update).client, now)).rejects.toThrow(
      "db down",
    );
    expect(Sentry.flush).toHaveBeenCalledOnce();
  });
});

describe("collection groups (SRS v7)", () => {
  it("marks the window before any call and collects everything in its first run", async () => {
    const { db, client } = fakeDb();
    const { slot, slow, results } = await runCollection(client, now);
    expect(slow).toBe(true);
    expect(slot).toEqual(now);
    expect(db.collectionRun.create).toHaveBeenCalledWith({
      data: { startedAt: now, slowSlot: quarter },
      select: { id: true },
    });
    expect(results.steamNews).toMatchObject({ status: "ok" });
    expect(collectSteamPlayers).toHaveBeenCalledWith(client, quarter);
  });

  it("collects only the war state and orders once the window's slow group was tried", async () => {
    vi.stubEnv("X_BEARER_TOKEN", "t");
    vi.stubEnv("GEMINI_API_KEY", "k");
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    const at = new Date("2026-10-27T04:07:03Z");
    const { slot, slow, results } = await runCollection(client, at);
    expect(slow).toBe(false);
    // Minute slot for the planet and order snapshots.
    expect(slot).toEqual(new Date("2026-10-27T04:07:00Z"));
    expect(results.status).toMatchObject({ status: "ok" });
    expect(results.assignment).toMatchObject({ status: "ok" });
    for (const name of [
      "newsFeed",
      "warStats",
      "x",
      "xDeleted",
      "steamPlayers",
      "steamNews",
    ])
      expect(results[name]).toEqual({ status: "skipped", reason: SLOW_DONE });
    for (const fn of [
      collectNewsFeed,
      collectWarStats,
      collectX,
      checkDeletedX,
      collectSteamPlayers,
      collectSteamNews,
    ])
      expect(fn).not.toHaveBeenCalled();
    // Translation runs every minute too (P-10).
    expect(translateItems).toHaveBeenCalledWith(
      client,
      expect.anything(),
      false,
    );
    // The row is opened without the window.
    expect(db.collectionRun.create).toHaveBeenCalledWith({
      data: { startedAt: at, slowSlot: null },
      select: { id: true },
    });
  });

  it("does not retry a failed slow source in the same window (billed X)", async () => {
    vi.stubEnv("X_BEARER_TOKEN", "t");
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    db.collectionRun.findFirst
      .mockResolvedValueOnce({ results: { x: { status: "error" } } })
      .mockResolvedValueOnce({ results: { x: { status: "error" } } });
    await runCollection(client, new Date("2026-10-27T04:01:02Z"));
    expect(collectX).not.toHaveBeenCalled();
  });

  it("yields to an unfinished earlier run", async () => {
    const { db, client } = fakeDb(undefined, { running: 1 });
    const out = await runCollection(client, now);
    expect(out.overlap).toBe(true);
    expect(db.collectionRun.create).not.toHaveBeenCalled();
    expect(collectStatus).not.toHaveBeenCalled();
    expect(db.collectionRun.update).not.toHaveBeenCalled();
  });

  it("rechecks the war only in the window's slow run", async () => {
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    db.collectionRun.findFirst.mockResolvedValueOnce({
      results: { status: { status: "error" } },
    });
    const { results } = await runCollection(
      client,
      new Date("2026-10-27T04:03:02Z"),
    );
    expect(collectWarInfo).not.toHaveBeenCalled();
    expect(results.warInfo).toEqual({ status: "skipped" });
  });

  it("writes war stats with the quarter-hour slot", async () => {
    const { db, client } = fakeDb();
    db.warStatsSnapshot.findFirst.mockResolvedValueOnce(null);
    const at = new Date("2026-10-27T04:01:02Z");
    await runCollection(client, at);
    expect(vi.mocked(collectWarStats).mock.calls[0][0]).toMatchObject({
      slot: quarter,
    });
    expect(vi.mocked(collectStatus).mock.calls[0][0]).toMatchObject({
      slot: new Date("2026-10-27T04:01:00Z"),
    });
  });

  it("reports a repeated transient slow failure from the last slow run, past minute runs", async () => {
    const { db, client } = fakeDb();
    db.collectionRun.findFirst
      .mockResolvedValueOnce({
        results: { steamNews: { status: "skipped", reason: SLOW_DONE } },
      })
      .mockResolvedValueOnce({ results: { steamNews: { status: "error" } } });
    vi.mocked(collectSteamNews).mockRejectedValueOnce(
      new SourceError("HTTP 503 x", "http", { status: 503 }),
    );
    await runCollection(client, now);
    expect(Sentry.captureException).toHaveBeenCalledOnce();
  });

  it("reports nothing from a minute run; the window's slow run does", async () => {
    const { client } = fakeDb(undefined, { slowTaken: 1 });
    vi.mocked(collectStatus).mockRejectedValueOnce(
      new SourceError("bad shape", "validation"),
    );
    const { results } = await runCollection(
      client,
      new Date("2026-10-27T04:05:02Z"),
    );
    expect(results.status).toMatchObject({ status: "error" });
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});

describe("translation every minute (SRS v7 P-10)", () => {
  const minute = new Date("2026-10-27T04:07:03Z");

  it("skips without pending text, before any run-history query", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(pendingTranslations).mockResolvedValueOnce([]);
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    const { results } = await runCollection(client, minute);
    expect(results.translate).toEqual({
      status: "skipped",
      reason: "nothing pending",
    });
    expect(translateItems).not.toHaveBeenCalled();
    expect(db.collectionRun.findFirst).not.toHaveBeenCalled();
  });

  it.each([[{ status: "error" }], [{ status: "ok", partial: true }]])(
    "leaves translation alone for the rest of a window after %o",
    async (tried) => {
      vi.stubEnv("GEMINI_API_KEY", "k");
      // 03:59:56 belongs to the 04:00 window (slotOf's 5 s clock-skew margin).
      const { client } = fakeDb(undefined, {
        slowTaken: 1,
        lastTried: tried,
        lastTriedAt: new Date("2026-10-27T03:59:56Z"),
      });
      const { results } = await runCollection(client, minute);
      expect(results.translate).toEqual({
        status: "skipped",
        reason: "failed this window",
      });
      expect(translateItems).not.toHaveBeenCalled();
    },
  );

  it("does not back off for a failure in the previous window", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const { client } = fakeDb(undefined, {
      slowTaken: 1,
      lastTried: { status: "error" },
      lastTriedAt: new Date("2026-10-27T03:59:50Z"),
    });
    await runCollection(client, minute);
    // Next window: one item alone.
    expect(translateItems).toHaveBeenCalledWith(
      client,
      expect.anything(),
      true,
    );
  });

  it("marks an answer that left text English, so the window backs off", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(translateItems).mockResolvedValueOnce({
      count: 2,
      translated: 1,
      left: 1,
    } as never);
    const { client } = fakeDb(undefined, { slowTaken: 1 });
    const { results } = await runCollection(client, minute);
    expect(results.translate).toMatchObject({ status: "ok", partial: true });
  });

  it("looks for the last Gemini call within a day only", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    await runCollection(client, minute);
    const where = db.collectionRun.findFirst.mock.calls.find(
      ([a]) => a?.where?.OR,
    )![0]!.where as unknown as { startedAt: { gt: Date } };
    expect(where.startedAt.gt).toEqual(new Date("2026-10-26T04:07:03Z"));
  });

  it("does not read the previous runs in a minute run", async () => {
    vi.stubEnv("GEMINI_API_KEY", "");
    const { db, client } = fakeDb(undefined, { slowTaken: 1 });
    await runCollection(client, minute);
    expect(db.collectionRun.findFirst).not.toHaveBeenCalled();
  });
});

describe("review fixes (SRS v7)", () => {
  it("runs as a minute run when another run takes the window at the same time", async () => {
    // The count saw no claim, but the unique index rejects the second insert (P-03).
    const { db, client } = fakeDb(undefined, { raced: true });
    const { slow, results } = await runCollection(client, now);
    expect(slow).toBe(false);
    expect(results.steamNews).toEqual({ status: "skipped", reason: SLOW_DONE });
    expect(collectSteamNews).not.toHaveBeenCalled();
    expect(db.collectionRun.create).toHaveBeenLastCalledWith({
      data: { startedAt: now, slowSlot: null },
      select: { id: true },
    });
  });

  it("counts the deadline from the start of the call", async () => {
    vi.useFakeTimers();
    vi.mocked(collectSteamNews).mockReturnValueOnce(new Promise(() => {}));
    const { db, client } = fakeDb();
    db.collectionRun.create.mockImplementationOnce(
      () =>
        new Promise((resolve) =>
          setTimeout(() => resolve({ id: BigInt(1) }), 5_000),
        ),
    );
    let done = false;
    const run = runCollection(client, now).then((r) => {
      done = true;
      return r;
    });
    await vi.advanceTimersByTimeAsync(DEADLINE_MS);
    expect(done).toBe(true);
    expect((await run).results.deadline).toMatchObject({ status: "error" });
  });

  it("reports a repeated transient translation failure, even from a minute run", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(translateItems).mockRejectedValueOnce(
      new SourceError("HTTP 503 g", "http", { status: 503 }),
    );
    const { client } = fakeDb(undefined, {
      slowTaken: 1,
      lastTried: { status: "error" },
    });
    await runCollection(client, new Date("2026-10-27T04:20:02Z"));
    expect(Sentry.captureException).toHaveBeenCalledOnce();
  });

  it("does not report a first transient translation failure", async () => {
    vi.stubEnv("GEMINI_API_KEY", "k");
    vi.mocked(translateItems).mockRejectedValueOnce(
      new SourceError("HTTP 503 g", "http", { status: 503 }),
    );
    const { client } = fakeDb(undefined, { slowTaken: 1 });
    await runCollection(client, new Date("2026-10-27T04:20:02Z"));
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });
});
