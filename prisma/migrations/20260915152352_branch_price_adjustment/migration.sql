/*
  Warnings:

  - A unique constraint covering the columns `[modules_menu_modifier_group_option_id,channel_id,branch_id]` on the table `modules_menu_option_channel_price` will be added. If there are existing duplicate values, this will fail.
  - A unique constraint covering the columns `[modules_product_id,modules_variant_id,channel_id,branch_id]` on the table `modules_product_channel_price` will be added. If there are existing duplicate values, this will fail.

*/
-- DropIndex
DROP INDEX "modules_menu_option_channel_price_option_channel_key";

-- DropIndex
DROP INDEX "modules_product_channel_price_product_variant_channel_key";

-- AlterTable
ALTER TABLE "modules_menu_option_channel_price" ADD COLUMN     "branch_id" BIGINT NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "modules_product_channel_price" ADD COLUMN     "branch_id" BIGINT NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "modules_branch_price_rule" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "markup_type" TEXT NOT NULL DEFAULT 'NONE',
    "markup_value" INTEGER NOT NULL DEFAULT 0,
    "rounding_step" INTEGER NOT NULL DEFAULT 0,
    "rounding_mode" TEXT NOT NULL DEFAULT 'UP',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_branch_price_rule_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "modules_branch_price_rule_organization_id_branch_id_key" ON "modules_branch_price_rule"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_menu_option_channel_price_branch_id_idx" ON "modules_menu_option_channel_price"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_menu_option_channel_price_option_channel_branch_key" ON "modules_menu_option_channel_price"("modules_menu_modifier_group_option_id", "channel_id", "branch_id");

-- CreateIndex
CREATE INDEX "modules_product_channel_price_branch_id_idx" ON "modules_product_channel_price"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_product_channel_price_variant_channel_branch_key" ON "modules_product_channel_price"("modules_product_id", "modules_variant_id", "channel_id", "branch_id");
