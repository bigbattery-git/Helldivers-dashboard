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
import { slotOf, SourceError } from "./util";
import { checkDeletedX, collectX } from "./x";

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
// Leaves room for the closing update (query_timeout 10s) and Sentry flush (2s) inside the 60 s budget the host cron allows a collect.
export const DEADLINE_MS = 40_000;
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
export async function runCollection(db: PrismaClient, now = new Date()) {
  const started = performance.now();
  const run = await db.collectionRun.create({ data: { startedAt: now } });
  const slot = slotOf(now);
  const results: Record<string, SourceResult> = {};
  // Awaited first thing in arrowhead(), so a failure is caught and recorded there.
  const previous = db.collectionRun
    .findFirst({
      where: { finishedAt: { not: null } },
      orderBy: { startedAt: "desc" },
      select: { results: true },
    })
    .then((r) => r?.results as Record<string, SourceResult> | undefined);

  const fail = async (name: string, error: unknown, ms?: number) => {
    const source = error instanceof SourceError ? error : undefined;
    results[name] = {
      status: "error",
      ms,
      kind: source?.kind,
      error: String(error).slice(0, 200),
    };
    // A one-off outage is only recorded; it is reported once the same source failed the run before too.
    if (
      isTransient(error) &&
      (await previous.catch(() => undefined))?.[name]?.status !== "error"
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
    // A failed Status may mean a new war season, so the WarID is checked again.
    const statusFailed = (await previous)?.status?.status === "error";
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
      for (const name of ["status", "assignment", "newsFeed", "warStats"])
        results[name] = { status: "skipped", reason: "no war row" };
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
    await step("newsFeed", () => collectNewsFeed(ctx));

    const lastStats = await db.warStatsSnapshot.findFirst({
      orderBy: { slot: "desc" },
    });
    if (!lastStats || slot.getTime() - lastStats.slot.getTime() >= HOUR_MS)
      await step("warStats", () => collectWarStats(ctx));
    else results.warStats = { status: "skipped" };
  };

  // X is optional and billed (ADR 0002): without a token the feed simply has no X items (F-03-6).
  const x = async () => {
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
  const translate = async () => {
    if (!process.env.GEMINI_API_KEY)
      results.translate = { status: "skipped", reason: "no key" };
    // The Gemini call and its writes must end before the deadline; the next run picks the text up.
    else if (
      performance.now() - started >
      DEADLINE_MS - TRANSLATE_TIMEOUT_MS - WRITE_MS
    )
      results.translate = { status: "skipped", reason: "no time" };
    else {
      // After a failed batch, one item alone tells whether it breaks the answer.
      const single = (await previous)?.translate?.status === "error";
      await step("translate", () => translatePending(db, now, single));
    }
  };

  let timer: ReturnType<typeof setTimeout> | undefined;
  // A hung source must not outlive the caller's timeout and leave the run unrecorded.
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      expired = true;
      fail("deadline", new Error(`collection exceeded ${DEADLINE_MS}ms`));
      resolve();
    }, DEADLINE_MS);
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
        step("steamPlayers", () => collectSteamPlayers(db, slot)),
        step("steamNews", () => collectSteamNews(db)),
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
  return { slot, results };
}
