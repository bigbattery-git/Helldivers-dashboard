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
  pendingTranslations,
  TIMEOUT_MS as TRANSLATE_TIMEOUT_MS,
  translateItems,
} from "./translate";
import { lastRun, SLOW_DONE, SLOW_SOURCES, type RunResults } from "./groups";
import {
  CLOCK_SKEW_MS,
  HOUR_MS,
  minuteSlotOf,
  slotOf,
  SourceError,
} from "./util";
import { checkDeletedX, collectX } from "./x";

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

// Opens the run row. It takes the 15-minute window for the slow group when no run has yet:
// `slow_slot` is unique, so of two runs claiming it at once only one insert succeeds (P-03).
async function openRun(db: PrismaClient, now: Date, slowSlot: Date | null) {
  const create = (slowSlot: Date | null) =>
    db.collectionRun.create({
      data: { startedAt: now, slowSlot },
      select: { id: true },
    });
  if (!slowSlot) return { id: (await create(null)).id, slow: false };
  try {
    return { id: (await create(slowSlot)).id, slow: true };
  } catch (error) {
    if ((error as { code?: string })?.code !== "P2002") throw error;
    return { id: (await create(null)).id, slow: false };
  }
}

// One collection pass (SRS v3 §5). Each source is isolated: a failure is recorded and the rest continue (D-08).
// Called every minute (SRS v7): the war state and major orders always run, the slow group only
// in the first run of each 15-minute window.
export async function runCollection(db: PrismaClient, now = new Date()) {
  const started = performance.now();
  // Planet and major-order snapshots use the minute; Steam, war stats and the slow group the quarter hour (P-02).
  const slot = minuteSlotOf(now);
  const quarter = slotOf(now);

  const [running, taken] = await Promise.all([
    // The previous minute's run is still going: leave this minute to it (P-04).
    db.collectionRun.count({
      where: {
        finishedAt: null,
        startedAt: { gt: new Date(now.getTime() - OVERLAP_MS) },
      },
    }),
    // Tried, not succeeded: a failed slow source waits for the next window, so the billed X
    // call is never repeated every minute. Checked first so the usual minute run does not hit
    // (and log) the unique violation; openRun settles a race.
    db.collectionRun.count({ where: { slowSlot: quarter } }),
  ]);
  if (running) return { slot, slow: false, overlap: true, results: {} };
  // Marked on the row before any call, so a run that dies still counts as having tried.
  const { id, slow } = await openRun(db, now, taken ? null : quarter);

  const results: Record<string, SourceResult> = {};
  if (!slow)
    for (const name of SLOW_SOURCES)
      results[name] = { status: "skipped", reason: SLOW_DONE };
  // Only the slow run reads it: the warInfo recheck and Sentry's "failed before too" (minute runs
  // report nothing). Slow sources come from the last run that tried them (withSlow).
  // Awaited first thing in arrowhead(), so a failure is caught and recorded there.
  const previous: Promise<RunResults> = slow
    ? lastRun(db).then((r) => r?.results ?? {})
    : Promise.resolve({});

  // `prior`: status of the same source's previous attempt, for the transient-error rule.
  const fail = async (
    name: string,
    error: unknown,
    ms?: number,
    prior = async () => (await previous)[name]?.status,
  ) => {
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
    if (
      isTransient(error) &&
      (await prior().catch(() => undefined)) !== "error"
    )
      return;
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
    prior?: () => Promise<string | undefined>,
  ) => {
    if (expired) return;
    const start = performance.now();
    const ms = () => Math.round(performance.now() - start);
    try {
      results[name] = { status: "ok", ...(await fn()), ms: ms() };
    } catch (error) {
      await fail(name, error, ms(), prior);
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
      // A minute run keeps its "slow group" reason for newsFeed and warStats.
      for (const name of ["status", "assignment", "newsFeed", "warStats"])
        results[name] ??= { status: "skipped", reason: "no war row" };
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
    if (!slow) return;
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
    if (!slow) return;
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
    if (!process.env.GEMINI_API_KEY) {
      results.translate = { status: "skipped", reason: "no key" };
      return;
    }
    // The Gemini call and its writes must end before the deadline; the next run picks the text up.
    if (
      performance.now() - started >
      DEADLINE_MS - TRANSLATE_TIMEOUT_MS - WRITE_MS
    ) {
      results.translate = { status: "skipped", reason: "no time" };
      return;
    }
    const items = await pendingTranslations(db, now);
    if (!items.length) {
      results.translate = { status: "skipped", reason: "nothing pending" };
      return;
    }
    // The last run that called Gemini (ok or error) within a day. Runs that had nothing to do
    // or backed off record "skipped", so they do not hide it.
    const last = await db.collectionRun.findFirst({
      where: {
        finishedAt: { not: null },
        startedAt: { gt: new Date(now.getTime() - DAY_MS) },
        OR: [
          { results: { path: ["translate", "status"], equals: "ok" } },
          { results: { path: ["translate", "status"], equals: "error" } },
        ],
      },
      orderBy: { startedAt: "desc" },
      select: { startedAt: true, results: true },
    });
    const tried = (last?.results as RunResults | undefined)?.translate;
    // Back off for the rest of the window after an error or a partial answer. The window as
    // slotOf counts it: a run a few seconds early belongs to the next one.
    if (
      last &&
      last.startedAt.getTime() >= quarter.getTime() - CLOCK_SKEW_MS &&
      (tried?.status === "error" || tried?.partial)
    ) {
      results.translate = { status: "skipped", reason: BACKED_OFF };
      return;
    }
    // After a failed batch, one item alone tells whether it breaks the answer.
    await step(
      "translate",
      async () => {
        const out = await translateItems(db, items, tried?.status === "error");
        // An item left English (broken markup) would otherwise be retried every minute.
        return out.left ? { ...out, partial: true } : out;
      },
      // For "failed before too": the last Gemini call, not a run that backed off.
      async () => tried?.status,
    );
  };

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
        where: { id },
        data: { finishedAt: new Date(), results },
      });
    } finally {
      // Serverless may freeze right after the response; send queued Sentry events first (ADR 0005).
      await Sentry.flush(2000);
    }
  }
  return { slot, slow, overlap: false, results };
}
