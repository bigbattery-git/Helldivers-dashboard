-- Two runs could take the same window before this index (SRS v7 P-03). Keep the earliest
-- claim of each window so the unique index can be built on existing data.
UPDATE "collection_run" c
SET "slow_slot" = NULL
WHERE "slow_slot" IS NOT NULL
  AND EXISTS (
    SELECT 1 FROM "collection_run" e
    WHERE e."slow_slot" = c."slow_slot" AND e."id" < c."id"
  );

-- DropIndex
DROP INDEX "collection_run_slow_slot_idx";

-- CreateIndex
CREATE UNIQUE INDEX "collection_run_slow_slot_key" ON "collection_run"("slow_slot");
