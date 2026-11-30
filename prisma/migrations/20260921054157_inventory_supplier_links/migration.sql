-- CreateTable
CREATE TABLE "modules_inventory_supplier" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "modules_inventory_id" BIGINT NOT NULL,
    "supplier_id" BIGINT NOT NULL,
    "is_preferred" BOOLEAN NOT NULL DEFAULT false,
    "supplier_sku" VARCHAR(200),
    "unit_cost" INTEGER,
    "currency_code" VARCHAR(3),
    "lead_time_days" INTEGER,
    "min_order_qty" DOUBLE PRECISION,
    "note" VARCHAR(2000),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_inventory_supplier_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_inventory_supplier_organization_id_supplier_id_idx" ON "modules_inventory_supplier"("organization_id", "supplier_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_inventory_supplier_item_supplier_key" ON "modules_inventory_supplier"("modules_inventory_id", "supplier_id");

-- AddForeignKey
ALTER TABLE "modules_inventory_supplier" ADD CONSTRAINT "modules_inventory_supplier_modules_inventory_id_fkey" FOREIGN KEY ("modules_inventory_id") REFERENCES "modules_inventory"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_inventory_supplier" ADD CONSTRAINT "modules_inventory_supplier_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "supplier"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written (Prisma ignores partial indexes at diff time) ────────────────────────────────

-- At most ONE preferred supplier per inventory row. `ModulesInventory.supplier_id` mirrors it.
CREATE UNIQUE INDEX "modules_inventory_supplier_one_preferred_key"
  ON "modules_inventory_supplier"("modules_inventory_id") WHERE "is_preferred";

-- Pointers left dangling at soft-deleted suppliers (the old delete path never cleared them).
-- From now on a supplier's soft-delete detaches its links and clears the pointer itself.
UPDATE "modules_inventory" i SET "supplier_id" = NULL
FROM "supplier" s
WHERE s."id" = i."supplier_id" AND s."deleted_at" IS NOT NULL;

-- Backfill: every live pointer becomes that row's preferred link, so nothing an existing
-- tenant sees changes — the same supplier, now as the starred row of a set of one.
INSERT INTO "modules_inventory_supplier"
  ("organization_id", "modules_inventory_id", "supplier_id", "is_preferred")
SELECT i."organization_id", i."id", i."supplier_id", true
FROM "modules_inventory" i
JOIN "supplier" s ON s."id" = i."supplier_id" AND s."deleted_at" IS NULL
WHERE i."supplier_id" IS NOT NULL
  AND i."deleted_at" IS NULL
  AND i."organization_id" IS NOT NULL;

-- Seed each backfilled link's unit cost from the newest receipt booked against that pairing,
-- where one exists with a real figure. Purely a convenience default; editable from the UI.
UPDATE "modules_inventory_supplier" l SET "unit_cost" = r."unit_cost_cents"
FROM (
  SELECT DISTINCT ON ("modules_inventory_id", "supplier_id")
         "modules_inventory_id", "supplier_id", "unit_cost_cents"
  FROM "modules_stock_receipt"
  WHERE "deleted_at" IS NULL
    AND "unit_cost_cents" > 0
    AND "supplier_id" IS NOT NULL
    AND "modules_inventory_id" IS NOT NULL
  ORDER BY "modules_inventory_id", "supplier_id", "created_at" DESC, "id" DESC
) r
WHERE r."modules_inventory_id" = l."modules_inventory_id"
  AND r."supplier_id" = l."supplier_id";
