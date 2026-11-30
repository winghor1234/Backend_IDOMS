-- AlterTable
ALTER TABLE "modules_menu" ADD COLUMN     "extras_enabled" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "modules_menu_extra" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "image_url" TEXT,
    "price" INTEGER NOT NULL DEFAULT 0,
    "max_quantity" INTEGER NOT NULL DEFAULT 3,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "menu_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "excluded_menu_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_menu_extra_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_menu_extra_cost_recipe" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_extra_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "quantity" DOUBLE PRECISION,
    "unit" TEXT,
    "modules_inventory_sub_id" BIGINT,
    "pack_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_extra_cost_recipe_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_menu_extra_organization_id_deleted_at_idx" ON "modules_menu_extra"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_menu_extra_organization_id_is_active_idx" ON "modules_menu_extra"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "modules_menu_extra_cost_recipe_organization_id_idx" ON "modules_menu_extra_cost_recipe"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_extra_cost_recipe_modules_menu_extra_id_idx" ON "modules_menu_extra_cost_recipe"("modules_menu_extra_id");

-- CreateIndex
CREATE INDEX "modules_menu_extra_cost_recipe_modules_inventory_id_idx" ON "modules_menu_extra_cost_recipe"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_menu_extra_cost_recipe_sub_idx" ON "modules_menu_extra_cost_recipe"("modules_inventory_sub_id");

-- AddForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" ADD CONSTRAINT "modules_menu_extra_cost_recipe_extra_fkey" FOREIGN KEY ("modules_menu_extra_id") REFERENCES "modules_menu_extra"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" ADD CONSTRAINT "modules_menu_extra_cost_recipe_inventory_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" ADD CONSTRAINT "modules_menu_extra_cost_recipe_sub_fkey" FOREIGN KEY ("modules_inventory_sub_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
