import { revalidateTag } from "next/cache";
import { after, connection } from "next/server";
import { authorized } from "@/lib/collect/auth";
import { runCollection } from "@/lib/collect/run";
import { refreshTargets } from "@/lib/data/cache";
import { getDb } from "@/lib/db";

// Called every minute by the server host cron (ADR 0007, ADR 0008, SRS v7).
export async function POST(request: Request) {
  await connection();
  if (
    !authorized(request.headers.get("authorization"), process.env.CRON_SECRET)
  )
    return Response.json({ ok: false }, { status: 401 });
  const { slot, slow, overlap, results } = await runCollection(getDb());
  // The previous run is still writing; it refreshes the cache when it ends (P-04).
  if (overlap) return Response.json({ ok: true, slot, skipped: "overlap" });
  // Minute runs refresh only the home page's live data (SRS v7 P-05).
  const { tags, paths } = refreshTargets(slow);
  // Expire the cached screens now (D-07): with "max" the page and its cached reads each served
  // one more stale round, so the warm-up below and open tabs still got old data.
  for (const tag of tags) revalidateTag(tag, { expire: 0 });
  // Request the pages ourselves so this request pays the blocking render, not a visitor.
  after(async () => {
    // shortcut: the tag invalidation is flushed concurrently with `after`, so wait for it; switch to a separate cron call if warms still miss.
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    await Promise.allSettled(
      paths.map((path) =>
        fetch(new URL(path, request.url), {
          signal: AbortSignal.timeout(10_000),
        }),
      ),
    );
  });
  return Response.json({ ok: true, slot, slow, results });
}
