-- AlterTable
ALTER TABLE "collection_run" ADD COLUMN     "slow_slot" TIMESTAMPTZ;

-- CreateIndex
CREATE UNIQUE INDEX "collection_run_slow_slot_key" ON "collection_run"("slow_slot");
