import { describe, expect, it } from "vitest";
import {
  behind,
  LIVE,
  MIN_REFRESH_MS,
  msToNextCheck,
  shouldRefresh,
  SLOW,
  STALL_RETRY,
} from "./refresh";

const at = (iso: string) => Date.parse(iso);

describe("behind (slow pages, 15-minute window + 2 min)", () => {
  it.each([
    // Before slot + 2 min the slow run may still be going.
    ["2026-10-29T11:45:00Z", "2026-10-29T12:01:59Z", false],
    ["2026-10-29T11:45:00Z", "2026-10-29T12:02:00Z", true],
    ["2026-10-29T11:45:00Z", "2026-10-29T12:14:59Z", true],
    // The current window's run is on screen, or a later minute run.
    ["2026-10-29T12:00:00.08Z", "2026-10-29T12:02:00Z", false],
    ["2026-10-29T12:06:30Z", "2026-10-29T12:10:00Z", false],
    // Collection stalled for several windows: keep trying.
    ["2026-10-29T10:00:00Z", "2026-10-29T12:03:00Z", true],
  ])("run %s at %s -> %s", (startedAt, now, expected) => {
    expect(behind(startedAt, at(now), SLOW)).toBe(expected);
  });

  it("counts a run a few seconds early (lagging app clock) for its window", () => {
    expect(
      behind("2026-10-29T11:59:57Z", at("2026-10-29T12:05:00Z"), SLOW),
    ).toBe(false);
    expect(
      behind("2026-10-29T11:59:50Z", at("2026-10-29T12:05:00Z"), SLOW),
    ).toBe(true);
  });

  it("treats a page without a run (build shell) as behind", () => {
    expect(behind(null, at("2026-10-29T12:05:00Z"), SLOW)).toBe(true);
  });
});

describe("behind (home, every minute + 30 s)", () => {
  it.each([
    // 12:05 run on screen; the 12:06 run is due from 12:06:30.
    ["2026-10-29T12:05:02Z", "2026-10-29T12:06:29Z", false],
    ["2026-10-29T12:05:02Z", "2026-10-29T12:06:30Z", true],
    ["2026-10-29T12:06:02Z", "2026-10-29T12:06:45Z", false],
  ])("run %s at %s -> %s", (startedAt, now, expected) => {
    expect(behind(startedAt, at(now), LIVE)).toBe(expected);
  });

  it("refreshes every minute when checks follow msToNextCheck", () => {
    // Tab opened at 12:00:10 showing the 12:00 run; each refresh brings the newest run.
    let now = at("2026-10-29T12:00:10Z");
    let startedAt = "2026-10-29T12:00:02Z";
    const refreshedAt: string[] = [];
    for (let i = 0; i < 5; i++) {
      now += msToNextCheck(now, LIVE);
      if (behind(startedAt, now, LIVE)) {
        refreshedAt.push(new Date(now).toISOString().slice(11, 19));
        startedAt = new Date(now - 28_000).toISOString();
      }
    }
    expect(refreshedAt).toEqual([
      "12:01:30",
      "12:02:30",
      "12:03:30",
      "12:04:30",
    ]);
  });
});

describe("msToNextCheck", () => {
  it.each([
    ["2026-10-29T12:00:10Z", LIVE, 20_000],
    ["2026-10-29T12:00:30Z", LIVE, 60_000],
    ["2026-10-29T12:00:45Z", LIVE, 45_000],
    // Slow pages check on the minute; quarter + 2 min is one of those minutes.
    ["2026-10-29T12:01:15Z", SLOW, 45_000],
  ] as const)("at %s", (now, cadence, expected) => {
    expect(msToNextCheck(at(now), cadence)).toBe(expected);
  });
});

describe("shouldRefresh", () => {
  const now = at("2026-10-29T12:30:40Z");

  it("refreshes every minute while the collector keeps up", () => {
    expect(shouldRefresh("2026-10-29T12:29:02Z", now, LIVE, now - 60_000)).toBe(
      true,
    );
  });

  it("backs off while the collector is down", () => {
    const old = "2026-10-29T12:00:02Z";
    expect(shouldRefresh(old, now, LIVE, null)).toBe(true);
    expect(shouldRefresh(old, now, LIVE, now - 60_000)).toBe(false);
    expect(shouldRefresh(old, now, LIVE, now - STALL_RETRY)).toBe(true);
  });

  it("does not refresh a page that is up to date", () => {
    expect(shouldRefresh("2026-10-29T12:30:02Z", now, LIVE, null)).toBe(false);
  });

  // UI-C1: /news re-ran its check right after each refresh and asked ~8 times a second while
  // its slow run had not landed (production 2026-12-23).
  it("does not refresh again right after a refresh while still behind", () => {
    const t = at("2026-10-29T12:17:10Z");
    const page = "2026-10-29T12:00:02Z";
    expect(shouldRefresh(page, t, SLOW, t - 1_000)).toBe(false);
    expect(shouldRefresh(page, t, SLOW, t - MIN_REFRESH_MS + 1)).toBe(false);
  });

  it("still refreshes on the next minute check, even one that lands 5 s early (jitter)", () => {
    expect(shouldRefresh("2026-10-29T12:29:02Z", now, LIVE, now - 55_000)).toBe(
      true,
    );
  });

  it("does not treat a slow page one window behind as stalled", () => {
    const t = at("2026-10-29T12:17:10Z");
    expect(shouldRefresh("2026-10-29T12:00:02Z", t, SLOW, t - 60_000)).toBe(
      true,
    );
  });
});
