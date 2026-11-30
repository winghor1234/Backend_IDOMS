-- AlterTable
ALTER TABLE "modules_menu_cost_recipe" ADD COLUMN     "modules_recipe_id" BIGINT;

-- AlterTable
ALTER TABLE "modules_menu_extra_cost_recipe" ADD COLUMN     "modules_recipe_id" BIGINT;

-- AlterTable
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD COLUMN     "modules_recipe_id" BIGINT;

-- CreateTable
CREATE TABLE "modules_recipe" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "yield_qty" DOUBLE PRECISION NOT NULL DEFAULT 1,
    "yield_unit" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "modules_recipe_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_recipe_line" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "recipe_id" BIGINT,
    "modules_inventory_id" BIGINT,
    "modules_recipe_id" BIGINT,
    "quantity" DOUBLE PRECISION,
    "unit" TEXT,
    "modules_inventory_sub_id" BIGINT,
    "pack_count" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_recipe_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_recipe_organization_id_deleted_at_idx" ON "modules_recipe"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_recipe_organization_id_is_active_idx" ON "modules_recipe"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "modules_recipe_organization_id_code_idx" ON "modules_recipe"("organization_id", "code");

-- CreateIndex
CREATE INDEX "modules_recipe_line_organization_id_idx" ON "modules_recipe_line"("organization_id");

-- CreateIndex
CREATE INDEX "modules_recipe_line_recipe_id_deleted_at_idx" ON "modules_recipe_line"("recipe_id", "deleted_at");

-- CreateIndex
CREATE INDEX "modules_recipe_line_modules_recipe_id_idx" ON "modules_recipe_line"("modules_recipe_id");

-- CreateIndex
CREATE INDEX "modules_recipe_line_modules_inventory_id_idx" ON "modules_recipe_line"("modules_inventory_id");

-- CreateIndex
CREATE INDEX "modules_recipe_line_modules_inventory_sub_id_idx" ON "modules_recipe_line"("modules_inventory_sub_id");

-- CreateIndex
CREATE INDEX "modules_menu_cost_recipe_recipe_idx" ON "modules_menu_cost_recipe"("modules_recipe_id");

-- CreateIndex
CREATE INDEX "modules_menu_extra_cost_recipe_recipe_idx" ON "modules_menu_extra_cost_recipe"("modules_recipe_id");

-- CreateIndex
CREATE INDEX "modules_menu_mod_cost_recipe_recipe_idx" ON "modules_menu_modifier_group_option_cost_recipe"("modules_recipe_id");

-- AddForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD CONSTRAINT "modules_menu_mod_cost_recipe_recipe_fkey" FOREIGN KEY ("modules_recipe_id") REFERENCES "modules_recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" ADD CONSTRAINT "modules_menu_extra_cost_recipe_recipe_fkey" FOREIGN KEY ("modules_recipe_id") REFERENCES "modules_recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_menu_cost_recipe" ADD CONSTRAINT "modules_menu_cost_recipe_recipe_fkey" FOREIGN KEY ("modules_recipe_id") REFERENCES "modules_recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_recipe_line" ADD CONSTRAINT "modules_recipe_line_recipe_id_fkey" FOREIGN KEY ("recipe_id") REFERENCES "modules_recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_recipe_line" ADD CONSTRAINT "modules_recipe_line_modules_recipe_id_fkey" FOREIGN KEY ("modules_recipe_id") REFERENCES "modules_recipe"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_recipe_line" ADD CONSTRAINT "modules_recipe_line_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_recipe_line" ADD CONSTRAINT "modules_recipe_line_modules_inventory_sub_id_fkey" FOREIGN KEY ("modules_inventory_sub_id") REFERENCES "modules_inventory_sub_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written (Prisma ignores CHECKs and partial indexes at diff time) ─────────────────────

-- A recipe line names an ingredient OR a nested recipe, never both and never neither.
ALTER TABLE "modules_recipe_line" ADD CONSTRAINT "modules_recipe_line_one_target"
  CHECK (("modules_inventory_id" IS NULL) <> ("modules_recipe_id" IS NULL));

-- Same rule on the three cost-recipe tables. NOT VALID: legacy rows written before packs and
-- recipes existed may carry a null inventory, and a deploy must not fail on them (the sale path
-- already skips a line with no ingredient). Validate by hand once
--   SELECT count(*) FROM <table> WHERE modules_inventory_id IS NULL AND modules_recipe_id IS NULL
-- is 0:  ALTER TABLE <table> VALIDATE CONSTRAINT <name>;
ALTER TABLE "modules_menu_cost_recipe" ADD CONSTRAINT "modules_menu_cost_recipe_one_target"
  CHECK (("modules_inventory_id" IS NULL) <> ("modules_recipe_id" IS NULL)) NOT VALID;
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" ADD CONSTRAINT "modules_menu_mod_cost_recipe_one_target"
  CHECK (("modules_inventory_id" IS NULL) <> ("modules_recipe_id" IS NULL)) NOT VALID;
ALTER TABLE "modules_menu_extra_cost_recipe" ADD CONSTRAINT "modules_menu_extra_cost_recipe_one_target"
  CHECK (("modules_inventory_id" IS NULL) <> ("modules_recipe_id" IS NULL)) NOT VALID;

-- A recipe code is unique among LIVE rows only, so a trashed recipe frees its code (mirrors
-- `etax_invoice_one_live_per_order`). Case is normalised by the service (upper-cased on write).
CREATE UNIQUE INDEX "modules_recipe_org_code_live_key"
  ON "modules_recipe"("organization_id", "code")
  WHERE "deleted_at" IS NULL AND "code" IS NOT NULL;
