-- AlterTable
ALTER TABLE "complaint" ADD COLUMN     "branch_id" BIGINT;

-- CreateIndex
CREATE INDEX "complaint_branch_id_idx" ON "complaint"("branch_id");

-- AddForeignKey
ALTER TABLE "complaint" ADD CONSTRAINT "complaint_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Backfill: a complaint with no business belongs to the branch of the member who recorded it.
UPDATE "complaint" AS c
SET "branch_id" = m."branch_id"
FROM "organization_member" AS m
WHERE c."project_id" IS NULL
  AND c."branch_id" IS NULL
  AND m."organization_id" = c."organization_id"
  AND m."user_id" = c."created_by";
