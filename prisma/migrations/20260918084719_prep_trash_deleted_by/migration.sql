-- AlterTable
ALTER TABLE "modules_prep_item" ADD COLUMN     "deleted_by" BIGINT;

-- CreateIndex
CREATE INDEX "modules_prep_item_organization_id_branch_id_deleted_at_idx" ON "modules_prep_item"("organization_id", "branch_id", "deleted_at");
