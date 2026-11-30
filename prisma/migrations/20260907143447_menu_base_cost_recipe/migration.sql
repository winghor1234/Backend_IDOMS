-- CreateTable
CREATE TABLE "modules_menu_cost_recipe" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "modules_menu_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "quantity" INTEGER,
    "unit" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_menu_cost_recipe_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_menu_cost_recipe_organization_id_idx" ON "modules_menu_cost_recipe"("organization_id");

-- CreateIndex
CREATE INDEX "modules_menu_cost_recipe_modules_menu_id_idx" ON "modules_menu_cost_recipe"("modules_menu_id");

-- CreateIndex
CREATE INDEX "modules_menu_cost_recipe_modules_inventory_id_idx" ON "modules_menu_cost_recipe"("modules_inventory_id");

-- AddForeignKey
ALTER TABLE "modules_menu_cost_recipe" ADD CONSTRAINT "modules_menu_cost_recipe_menu_fkey" FOREIGN KEY ("modules_menu_id") REFERENCES "modules_menu"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_cost_recipe" ADD CONSTRAINT "modules_menu_cost_recipe_inventory_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
