-- Optional scan code on the three setup entities that had none, each with the same
-- org-unique rule as `supplier` (NOT partial on `deleted_at`: a trashed row keeps its code and
-- the service's trashed-conflict path says "restore it"). New columns are all-NULL, and a
-- unique index ignores NULLs, so this cannot fail on existing rows.

-- AlterTable
ALTER TABLE "customer" ADD COLUMN     "barcode" TEXT;

-- AlterTable
ALTER TABLE "modules_menu_extra" ADD COLUMN     "barcode" TEXT;

-- AlterTable
ALTER TABLE "modules_recipe" ADD COLUMN     "barcode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "customer_organization_id_barcode_key" ON "customer"("organization_id", "barcode");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_extra_organization_id_barcode_key" ON "modules_menu_extra"("organization_id", "barcode");

-- CreateIndex
CREATE UNIQUE INDEX "modules_recipe_organization_id_barcode_key" ON "modules_recipe"("organization_id", "barcode");
