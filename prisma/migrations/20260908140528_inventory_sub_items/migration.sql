-- AlterTable
ALTER TABLE "modules_menu_cost_recipe" ADD COLUMN     "modules_inventory_sub_id" BIGINT,
ADD COLUMN     "pack_count" INTEGER;

-- AlterTable
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD COLUMN     "modules_inventory_sub_id" BIGINT,
ADD COLUMN     "pack_count" INTEGER;

-- AlterTable
ALTER TABLE "modules_prep_item_line" ADD COLUMN     "modules_inventory_sub_id" BIGINT,
ADD COLUMN     "pack_count" INTEGER;

-- CreateTable
CREATE TABLE "modules_inventory_sub_item" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "parent_inventory_id" BIGINT NOT NULL,
    "parent_barcode" TEXT,
    "name" TEXT NOT NULL,
    "barcode" TEXT,
    "code" TEXT,
    "pack_unit_code" TEXT NOT NULL,
    "pack_qty" INTEGER NOT NULL,
    "pack_qty_unit" TEXT NOT NULL,
    "station_type" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_inventory_sub_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_inventory_sub_item_source" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "sub_item_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "source_inventory_id" BIGINT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_inventory_sub_item_source_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_inventory_sub_item_organization_id_barcode_idx" ON "modules_inventory_sub_item"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_inventory_sub_item_organization_id_parent_inventory_idx" ON "modules_inventory_sub_item"("organization_id", "parent_inventory_id");

-- CreateIndex
CREATE INDEX "modules_inventory_sub_item_organization_id_deleted_at_idx" ON "modules_inventory_sub_item"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_inventory_sub_item_source_organization_id_idx" ON "modules_inventory_sub_item_source"("organization_id");

-- CreateIndex
CREATE INDEX "modules_inventory_sub_item_source_source_inventory_id_idx" ON "modules_inventory_sub_item_source"("source_inventory_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_sub_item_source_sub_item_id_branch_id_key" ON "modules_inventory_sub_item_source"("sub_item_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_menu_cost_recipe_modules_inventory_sub_id_idx" ON "modules_menu_cost_recipe"("modules_inventory_sub_id");

-- CreateIndex
CREATE INDEX "modules_menu_mod_cost_recipe_sub_idx" ON "modules_menu_modifier_group_option_cost_recipe"("modules_inventory_sub_id");

-- CreateIndex
CREATE INDEX "modules_prep_item_line_modules_inventory_sub_id_idx" ON "modules_prep_item_line"("modules_inventory_sub_id");

-- AddForeignKey
ALTER TABLE "modules_inventory_sub_item" ADD CONSTRAINT "modules_inventory_sub_item_parent_inventory_id_fkey" FOREIGN KEY ("parent_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_sub_item_source" ADD CONSTRAINT "modules_inventory_sub_item_source_sub_item_id_fkey" FOREIGN KEY ("sub_item_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_sub_item_source" ADD CONSTRAINT "modules_inventory_sub_item_source_source_inventory_id_fkey" FOREIGN KEY ("source_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD CONSTRAINT "modules_menu_mod_cost_recipe_sub_fkey" FOREIGN KEY ("modules_inventory_sub_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_cost_recipe" ADD CONSTRAINT "modules_menu_cost_recipe_sub_fkey" FOREIGN KEY ("modules_inventory_sub_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_prep_item_line" ADD CONSTRAINT "modules_prep_item_line_modules_inventory_sub_id_fkey" FOREIGN KEY ("modules_inventory_sub_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
