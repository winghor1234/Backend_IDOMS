/*
  Warnings:

  - You are about to drop the `modules_inventory_fractional_residue` table. If the table is not empty, all the data it contains will be lost.

*/
-- DropForeignKey
ALTER TABLE "modules_inventory_fractional_residue" DROP CONSTRAINT "modules_inventory_fractional_residue_modules_inventory_id_fkey";

-- AlterTable
ALTER TABLE "modules_inventory" ALTER COLUMN "current_stock" SET DEFAULT 0,
ALTER COLUMN "current_stock" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "min_stock" SET DEFAULT 0,
ALTER COLUMN "min_stock" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "max_stock" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_inventory_batch" ALTER COLUMN "qty_received" SET DEFAULT 0,
ALTER COLUMN "qty_received" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "qty_remaining" SET DEFAULT 0,
ALTER COLUMN "qty_remaining" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_inventory_kitchen_stock" ALTER COLUMN "qty" SET DEFAULT 0,
ALTER COLUMN "qty" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_menu_cost_recipe" ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_prep_batch" ALTER COLUMN "batches" SET DEFAULT 1,
ALTER COLUMN "batches" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "produced_qty" SET DEFAULT 0,
ALTER COLUMN "produced_qty" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "wasted_qty" SET DEFAULT 0,
ALTER COLUMN "wasted_qty" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_prep_batch_line" ALTER COLUMN "quantity_consumed" SET DEFAULT 0,
ALTER COLUMN "quantity_consumed" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_prep_item" ALTER COLUMN "batch_yield_qty" SET DEFAULT 1,
ALTER COLUMN "batch_yield_qty" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_prep_item_line" ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_stock_movement" ALTER COLUMN "qty" SET DATA TYPE DOUBLE PRECISION;

-- DropTable
DROP TABLE "modules_inventory_fractional_residue";
