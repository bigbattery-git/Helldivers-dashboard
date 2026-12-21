import { describe, expect, it } from "vitest";
import { refreshTargets } from "./cache";

describe("refreshTargets (SRS v7 P-05)", () => {
  it("refreshes only the home page's live data after a minute run", () => {
    expect(refreshTargets(false)).toEqual({
      tags: ["war", "assignment", "collection"],
      paths: ["/"],
    });
  });

  it("refreshes every page after the window's slow run", () => {
    const { tags, paths } = refreshTargets(true);
    expect(tags).toEqual(
      expect.arrayContaining(["news", "stats", "collection-slow", "war"]),
    );
    expect(paths).toEqual(["/", "/news", "/stats"]);
  });
});
