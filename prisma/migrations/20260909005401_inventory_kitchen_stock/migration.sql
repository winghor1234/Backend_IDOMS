-- AlterTable
ALTER TABLE "modules_stock_movement" ADD COLUMN     "modules_kitchen_id" BIGINT;

-- CreateTable
CREATE TABLE "modules_inventory_kitchen_stock" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "modules_inventory_id" BIGINT NOT NULL,
    "modules_kitchen_id" BIGINT NOT NULL,
    "qty" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_inventory_kitchen_stock_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_inventory_kitchen_stock_organization_id_modules_kit_idx" ON "modules_inventory_kitchen_stock"("organization_id", "modules_kitchen_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_kitchen_stock_modules_inventory_id_module_key" ON "modules_inventory_kitchen_stock"("modules_inventory_id", "modules_kitchen_id");

-- CreateIndex
CREATE INDEX "modules_stock_movement_modules_inventory_id_modules_kitchen_idx" ON "modules_stock_movement"("modules_inventory_id", "modules_kitchen_id");

-- AddForeignKey
ALTER TABLE "modules_inventory_kitchen_stock" ADD CONSTRAINT "modules_inventory_kitchen_stock_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;
