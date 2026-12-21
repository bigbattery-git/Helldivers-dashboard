import { describe, expect, it } from "vitest";
import { SLOW_DONE, withSlow } from "./groups";

describe("withSlow", () => {
  it("takes deferred slow sources from the last slow run", () => {
    expect(
      withSlow(
        {
          status: { status: "ok" },
          newsFeed: { status: "skipped", reason: SLOW_DONE },
        },
        { status: { status: "error" }, newsFeed: { status: "error" } },
      ),
    ).toEqual({ status: { status: "ok" }, newsFeed: { status: "error" } });
  });

  it("keeps the latest run's own skips and results", () => {
    const latest = {
      x: { status: "skipped", reason: "no token" },
      steamNews: { status: "ok" },
    };
    expect(withSlow(latest, { x: { status: "error" } })).toEqual(latest);
  });

  it("works without either run", () => {
    expect(withSlow(undefined, undefined)).toEqual({});
  });
});
