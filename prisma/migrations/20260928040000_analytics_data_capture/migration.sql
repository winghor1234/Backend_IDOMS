-- Sales Reporting & AI Analytics — WP1 data capture.
-- Additive only, every new column nullable: NULL means "before this migration", never a fabricated
-- zero or "Uncategorized". No backfill of cost or category history — see docs/audits/
-- sales-reports-UX-UI-AUDIT-AND-PLAN.md and the linkage-only backfill script for what does get
-- filled in after this ships.

-- AlterTable
ALTER TABLE "modules_stock_movement" ADD COLUMN     "sale_order_id" BIGINT,
ADD COLUMN     "sale_order_line_id" BIGINT,
ADD COLUMN     "unit_cost" INTEGER;

-- AlterTable
ALTER TABLE "org_currency" ADD COLUMN     "rate_updated_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "sale_order_line" ADD COLUMN     "category_id" BIGINT,
ADD COLUMN     "category_name" TEXT;

-- CreateTable
CREATE TABLE "return_transaction_line" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "return_transaction_id" BIGINT NOT NULL,
    "sale_order_line_id" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "refund_cents" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "return_transaction_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "return_transaction_line_return_transaction_id_idx" ON "return_transaction_line"("return_transaction_id");

-- CreateIndex
CREATE INDEX "return_transaction_line_sale_order_line_id_idx" ON "return_transaction_line"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "modules_stock_movement_organization_id_sale_order_line_id_idx" ON "modules_stock_movement"("organization_id", "sale_order_line_id");

-- CreateIndex
CREATE INDEX "modules_stock_movement_organization_id_sale_order_id_idx" ON "modules_stock_movement"("organization_id", "sale_order_id");

-- Backfill: existing org_currency rows have no "last changed" history, so seed rate_updated_at from
-- updated_at rather than leaving every pre-existing row looking like its rate has never been set.
UPDATE "org_currency" SET "rate_updated_at" = "updated_at" WHERE "rate_updated_at" IS NULL;
