import { afterEach, describe, expect, it, vi } from "vitest";

const { PrismaClient } = vi.hoisted(() => ({ PrismaClient: vi.fn() }));
vi.mock("@prisma/adapter-pg", () => ({ PrismaPg: vi.fn() }));
vi.mock("@/generated/prisma/client", () => ({ PrismaClient }));

describe("getDb", () => {
  afterEach(() => {
    delete (globalThis as { prisma?: unknown }).prisma;
  });

  // Minute snapshot batches get a new plan-cache key nearly every run; a cache kept every
  // ~1.5 MB plan until the server ran out of heap (heap OOM every ~157 runs).
  it("creates the client without a query plan cache", async () => {
    const { getDb } = await import("./db");
    getDb();
    expect(PrismaClient).toHaveBeenCalledTimes(1);
    expect(PrismaClient.mock.calls[0][0]).toMatchObject({
      queryPlanCacheMaxSize: 0,
    });
  });
});
