import * as Sentry from "@sentry/nextjs";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import {
  collectAssignments,
  collectNewsFeed,
  collectStatus,
  collectWarInfo,
  collectWarStats,
  newMirror,
  type CollectContext,
} from "./arrowhead";
import { collectSteamNews, collectSteamPlayers } from "./steam";
import {
  TIMEOUT_MS as TRANSLATE_TIMEOUT_MS,
  translatePending,
} from "./translate";
import { SLOW_DONE, withSlow, type RunResults } from "./groups";
import { CLOCK_SKEW_MS, minuteSlotOf, slotOf, SourceError } from "./util";
import { checkDeletedX, collectX } from "./x";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Leaves room for the closing update (query_timeout 10s) and Sentry flush (2s) inside the
// host cron's wget timeout (55 s), so a run ends before the next minute's call (SRS v7 P-04).
export const DEADLINE_MS = 40_000;
// An unfinished run younger than this is still working; an older one died without closing.
const OVERLAP_MS = 60_000;
// Recorded for translate once it failed or left text English in this window (SRS v7 P-10).
const BACKED_OFF = "failed this window";
// Room for the translation writes after the Gemini call.
const WRITE_MS = 5_000;

type SourceResult =
  | ({ status: "ok"; ms: number } & Prisma.InputJsonObject)
  | { status: "error"; ms?: number; kind?: string; error: string }
  | { status: "skipped"; reason?: string };

// Rate limits, 5xx, timeouts and network drops: they usually clear by the next run.
const isTransient = (error: unknown) =>
  error instanceof SourceError
    ? error.kind === "http" &&
      typeof error.extra?.status === "number" &&
      (error.extra.status === 429 || error.extra.status >= 500)
    : error instanceof Error &&
      (error.name === "TimeoutError" ||
        error.name === "AbortError" ||
        (error instanceof TypeError && error.message === "fetch failed"));

// One collection pass (SRS v3 §5). Each source is isolated: a failure is recorded and the rest continue (D-08).
// Called every minute (SRS v7): the war state and major orders always run, the slow group only
// in the first run of each 15-minute window.
export async function runCollection(db: PrismaClient, now = new Date()) {
  const started = performance.now();
  const run = await db.collectionRun.create({ data: { startedAt: now } });
  // Planet and major-order snapshots use the minute; Steam, war stats and the slow group the quarter hour (P-02).
  const slot = minuteSlotOf(now);
  const quarter = slotOf(now);

  // The previous minute's run is still going: leave this minute to it (P-04). The later run
  // (higher id) is the one that yields, so two calls at once never both run.
  const running = await db.collectionRun.count({
    where: {
      id: { lt: run.id },
      finishedAt: null,
      startedAt: { gt: new Date(now.getTime() - OVERLAP_MS) },
    },
  });
  if (running) {
    await db.collectionRun.delete({ where: { id: run.id } });
    return { slot, slow: false, overlap: true, results: {} };
  }

  // Tried, not succeeded: a failed slow source waits for the next window, so the billed X
  // call is never repeated every minute. Marked before any call, so a run that dies still counts (P-03).
  // `slow_slot` is unique: of two runs claiming the window at once, only one write succeeds.
  // The count first keeps the usual minute run from hitting (and logging) the unique violation.
  const taken = await db.collectionRun.count({ where: { slowSlot: quarter } });
  const slow =
    !taken &&
    (await db.collectionRun
      .update({ where: { id: run.id }, data: { slowSlot: quarter } })
      .then(
        () => true,
        (error: unknown) => {
          if ((error as { code?: string })?.code === "P2002") return false;
          throw error;
        },
      ));
  const later = { status: "skipped", reason: SLOW_DONE } as const;
  // Translate status of the last run that called Gemini, set by translate().
  let translateBefore: string | undefined;

  const results: Record<string, SourceResult> = {};
  const lastResults = (where: Prisma.CollectionRunWhereInput) =>
    db.collectionRun
      .findFirst({
        where: { finishedAt: { not: null }, ...where },
        orderBy: { startedAt: "desc" },
        select: { results: true },
      })
      .then((r) => r?.results as RunResults | undefined);
  // Awaited first thing in arrowhead(), so a failure is caught and recorded there.
  // Slow sources come from the last run that tried them, not the last minute's run.
  const previous = Promise.all([
    lastResults({}),
    lastResults({ slowSlot: { not: null } }),
  ]).then(([latest, lastSlow]) => withSlow(latest, lastSlow));

  const fail = async (name: string, error: unknown, ms?: number) => {
    const source = error instanceof SourceError ? error : undefined;
    results[name] = {
      status: "error",
      ms,
      kind: source?.kind,
      error: String(error).slice(0, 200),
    };
    // Minute runs only record: a lasting outage would otherwise send 1,440 events a day per
    // source. The window's slow run reports it, by the rules below (SRS v7 P-01). Translation
    // already stops for the window after an error, so it reports from any run (P-10).
    if (!slow && name !== "translate") return;
    // A one-off outage is only recorded; it is reported once the same source failed the run before too.
    // For translation "before" is the last run that called Gemini, not one that backed off.
    const before =
      name === "translate"
        ? translateBefore
        : (await previous.catch(() => undefined))?.[name]?.status;
    if (isTransient(error) && before !== "error") return;
    Sentry.captureException(error, {
      tags: { source: name },
      extra: source?.extra,
    });
  };

  // Set at the deadline: the run is already closed, so no step may start after it.
  // shortcut: a step already running still finishes and may write after the cache refresh; pass an AbortSignal down if that shows up.
  let expired = false;
  const step = async (
    name: string,
    fn: () => Promise<Prisma.InputJsonObject>,
  ) => {
    if (expired) return;
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    try {
      results[name] = { status: "ok", ...(await fn()), ms: ms() };
    } catch (error) {
      await fail(name, error, ms());
    }
  };

  // Arrowhead calls stay sequential (one host); Steam runs alongside so a hanging host cannot starve it.
  const arrowhead = async () => {
    const mirror = newMirror();
    // A failed Status may mean a new war season, so the WarID is checked again: once per
    // window, so an outage does not add two mirror calls to every minute (P-09).
    const statusFailed = slow && (await previous).status?.status === "error";
    // Daily refresh decided from DB state, so a missed slot or the first run still triggers it (D-02).
    let war = await db.war.findFirst({ orderBy: { id: "desc" } });
    if (
      !war ||
      statusFailed ||
      now.getTime() - war.infoUpdatedAt.getTime() > DAY_MS ||
      (await db.planet.count()) === 0
    ) {
      await step("warInfo", () => collectWarInfo(db, now, mirror));
      war = await db.war.findFirst({ orderBy: { id: "desc" } });
    } else results.warInfo = { status: "skipped" };
    if (!war) {
      for (const name of [
        "status",
        "assignment",
        ...(slow ? ["newsFeed", "warStats"] : []),
      ])
        results[name] = { status: "skipped", reason: "no war row" };
      if (!slow) results.newsFeed = results.warStats = later;
      return;
    }

    const ctx: CollectContext = {
      db,
      now,
      slot,
      warId: war.id,
      offset: war.timeOffsetSec,
      mirror,
    };
    await step("status", () => collectStatus(ctx));
    await step("assignment", () => collectAssignments(ctx));
    if (!slow) {
      results.newsFeed = results.warStats = later;
      return;
    }
    await step("newsFeed", () => collectNewsFeed(ctx));

    const lastStats = await db.warStatsSnapshot.findFirst({
      orderBy: { slot: "desc" },
    });
    if (!lastStats || quarter.getTime() - lastStats.slot.getTime() >= HOUR_MS)
      await step("warStats", () => collectWarStats({ ...ctx, slot: quarter }));
    else results.warStats = { status: "skipped" };
  };

  // X is optional and billed (ADR 0002): without a token the feed simply has no X items (F-03-6).
  const x = async () => {
    if (!slow) {
      results.x = results.xDeleted = later;
      return;
    }
    if (!process.env.X_BEARER_TOKEN) {
      results.x = { status: "skipped", reason: "no token" };
      return;
    }
    await step("x", () => collectX(db));
    const checkedToday = await db.collectionRun.findFirst({
      where: {
        startedAt: { gt: new Date(now.getTime() - DAY_MS) },
        results: { path: ["xDeleted", "status"], equals: "ok" },
      },
      select: { id: true },
    });
    if (checkedToday) results.xDeleted = { status: "skipped" };
    else await step("xDeleted", () => checkDeletedX(db, now));
  };

  // After Arrowhead and X, so this run's new English text is translated right away (ADR 0006).
  // Every run, not only the slow one: a new major order must not stay English for 15 minutes.
  // Gemini is only called with pending text, and after an error or a partial answer the rest of
  // the window leaves it alone, so the day's calls stay near the 96 of the 15-minute cadence (SRS v7 P-10).
  const translate = async () => {
    if (!process.env.GEMINI_API_KEY)
      results.translate = { status: "skipped", reason: "no key" };
    // The Gemini call and its writes must end before the deadline; the next run picks the text up.
    else if (
      performance.now() - started >
      DEADLINE_MS - TRANSLATE_TIMEOUT_MS - WRITE_MS
    )
      results.translate = { status: "skipped", reason: "no time" };
    else if (
      await db.collectionRun.count({
        where: {
          id: { not: run.id },
          // The window as slotOf counts it: a run a few seconds early belongs to the next one.
          startedAt: { gte: new Date(quarter.getTime() - CLOCK_SKEW_MS) },
          OR: [
            { results: { path: ["translate", "status"], equals: "error" } },
            { results: { path: ["translate", "partial"], equals: true } },
          ],
        },
      })
    )
      results.translate = { status: "skipped", reason: BACKED_OFF };
    else {
      // After a failed batch, one item alone tells whether it breaks the answer. "Last tried"
      // skips the runs that had nothing to do or backed off.
      const lastTried = await db.collectionRun.findFirst({
        where: {
          finishedAt: { not: null },
          OR: [
            { results: { path: ["translate", "status"], equals: "ok" } },
            { results: { path: ["translate", "status"], equals: "error" } },
          ],
        },
        orderBy: { startedAt: "desc" },
        select: { results: true },
      });
      translateBefore = (lastTried?.results as RunResults | undefined)
        ?.translate?.status;
      const single = translateBefore === "error";
      await step("translate", async () => {
        const out = await translatePending(db, now, single);
        // An item left English (broken markup) would otherwise be retried every minute.
        return out.left ? { ...out, partial: true } : out;
      });
      // No pending text: no Gemini call was made.
      const r = results.translate;
      if (r?.status === "ok" && r.count === 0)
        results.translate = { status: "skipped", reason: "nothing pending" };
    }
  };

  if (!slow) results.steamPlayers = results.steamNews = later;

  let timer: ReturnType<typeof setTimeout> | undefined;
  // A hung source must not outlive the caller's timeout and leave the run unrecorded.
  // Counted from the start of the call: the run row and the window checks use the budget too.
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(
      () => {
        expired = true;
        fail("deadline", new Error(`collection exceeded ${DEADLINE_MS}ms`));
        resolve();
      },
      Math.max(0, DEADLINE_MS - (performance.now() - started)),
    );
  });
  try {
    await Promise.race([
      Promise.all([
        // Steps record their own failures; this only catches the DB reads between them.
        Promise.all([
          arrowhead().catch((error) => fail("arrowhead", error)),
          x().catch((error) => fail("x", error)),
        ])
          .then(translate)
          .catch((error) => fail("translate", error)),
        ...(slow
          ? [
              step("steamPlayers", () => collectSteamPlayers(db, quarter)),
              step("steamNews", () => collectSteamNews(db)),
            ]
          : []),
      ]),
      deadline,
    ]);
  } finally {
    clearTimeout(timer);
    try {
      // Always close the run, so a crash still leaves which sources finished (D-05).
      await db.collectionRun.update({
        where: { id: run.id },
        data: { finishedAt: new Date(), results },
      });
    } finally {
      // Serverless may freeze right after the response; send queued Sentry events first (ADR 0005).
      await Sentry.flush(2000);
    }
  }
  return { slot, slow, overlap: false, results };
}
