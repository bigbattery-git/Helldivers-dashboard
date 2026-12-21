-- AlterTable
ALTER TABLE "collection_run" ADD COLUMN     "slow_slot" TIMESTAMPTZ;

-- CreateIndex
CREATE INDEX "collection_run_slow_slot_idx" ON "collection_run"("slow_slot");
