import type { z } from "zod";

export const MINUTE_MS = 60 * 1000;
export const SLOT_MS = 15 * MINUTE_MS;
export const HOUR_MS = 60 * MINUTE_MS;
const USER_AGENT = "helldivers-dashboard (contact: GitHub Bigbattery)";

// A cron call that a lagging app clock reads a little early still gets its own slot.
// Seconds, not a minute: runs come every minute, so a larger margin would pull the
// previous minute's run into the next slot (SRS v7 P-02).
export const CLOCK_SKEW_MS = 5 * 1000;

const floorTo = (date: Date, ms: number) =>
  new Date(Math.floor((date.getTime() + CLOCK_SKEW_MS) / ms) * ms);

// Start of the 15-minute slot (UTC) for `date` (SRS v3 D-04): Steam, war stats and the
// once-per-window slow group (SRS v7 P-02, P-03).
export const slotOf = (date: Date) => floorTo(date, SLOT_MS);

// Start of the 1-minute slot (UTC): planet and major-order snapshots (SRS v7 P-02).
export const minuteSlotOf = (date: Date) => floorTo(date, MINUTE_MS);

// Rows of the first slot in each 15-minute window. Charts and retention keep only these, so the
// newest two days are not 15 times denser than the rest (SRS v7 P-07). The first slot, not the
// :00/:15/:30/:45 one: when that minute's run failed or yielded, the :01 row stands in.
// The SQL side (stats.ts, retention.sql) groups by `extract(epoch from slot)::bigint / 900`.
export function firstPerWindow<T>(rows: T[], slotOfRow: (row: T) => Date) {
  const first = new Map<number, number>();
  for (const r of rows) {
    const t = slotOfRow(r).getTime();
    const w = Math.floor(t / SLOT_MS);
    if (!(first.get(w)! <= t)) first.set(w, t);
  }
  return rows.filter(
    (r) =>
      first.get(Math.floor(slotOfRow(r).getTime() / SLOT_MS)) ===
      slotOfRow(r).getTime(),
  );
}

// Arrowhead times are war seconds: real unix seconds = offset + war time.
export const warTimeToDate = (offsetSec: number, warTime: number) =>
  new Date((offsetSec + warTime) * 1000);

export const hasHangul = (text: string) => /[가-힣]/.test(text);
// Nothing to translate: Korean already, or empty.
export const isKorean = (text: string) => !text.trim() || hasHangul(text);

// A failed source. `extra` goes to Sentry with the error (ADR 0005).
export class SourceError extends Error {
  constructor(
    message: string,
    readonly kind: "http" | "validation",
    readonly extra?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "SourceError";
  }
}

export async function fetchText(
  url: string,
  headers: Record<string, string> = {},
): Promise<{ text: string; date: Date }> {
  const res = await fetch(url, {
    headers: { "User-Agent": USER_AGENT, ...headers },
    // 8 s keeps the sequential Arrowhead chain (at most 6 calls) under the 60 s collect budget
    signal: AbortSignal.timeout(8_000),
    cache: "no-store",
  });
  const text = await res.text();
  if (!res.ok)
    throw new SourceError(`HTTP ${res.status} ${url}`, "http", {
      status: res.status,
      body: text.slice(0, 2048),
    });
  const date = res.headers.get("date");
  return { text, date: date ? new Date(date) : new Date() };
}

export async function fetchJson<T>(
  url: string,
  schema: z.ZodType<T>,
  headers?: Record<string, string>,
): Promise<{ data: T; date: Date }> {
  const { text, date } = await fetchText(url, headers);
  return { data: parseJson(text, schema, url), date };
}

export function parseJson<T>(text: string, schema: z.ZodType<T>, url: string) {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new SourceError(`invalid JSON from ${url}`, "validation", {
      body: text.slice(0, 2048),
    });
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success)
    throw new SourceError(`validation failed for ${url}`, "validation", {
      issues: parsed.error.issues.slice(0, 20),
      body: text.slice(0, 2048),
    });
  return parsed.data;
}
