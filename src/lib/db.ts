import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import { databaseUrl } from "./db-url";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

// Lazy so that importing this module during `next build` needs no DATABASE_URL.
export function getDb(): PrismaClient {
  if (!globalForPrisma.prisma) {
    // pg waits forever by default; bound every DB call so /api/collect finishes inside its 60 s budget.
    const adapter = new PrismaPg({
      connectionString: databaseUrl(),
      connectionTimeoutMillis: 5_000,
      statement_timeout: 8_000,
      query_timeout: 10_000,
    });
    // No query plan cache: its key marks which parameters hold equal values, so the per-minute
    // snapshot batches (273 rows) get a new key nearly every run. Each ~1.5 MB plan then stayed
    // in the 1,000-entry cache until the 259 MB heap ran out, every ~157 runs.
    globalForPrisma.prisma = new PrismaClient({
      adapter,
      queryPlanCacheMaxSize: 0,
    });
  }
  return globalForPrisma.prisma;
}
