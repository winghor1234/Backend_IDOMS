-- Retail cutover, step 2 of 3: COPY the legacy product tables into the `retail_*` family.
--
-- Ids are PRESERVED wherever anything outside these tables points at them (promotions'
-- `product_ids[]`, combo option ids, order-line links, translations, the POS offline queue):
-- retail_product, retail_variant, retail_product_media, retail_stock_lot, retail_stock_movement
-- and sale_order_line_retail_product keep their legacy ids and get their sequences bumped past
-- them. retail_stock (one cell per product × variant × branch) and retail_channel_price are
-- fresh: they merge two legacy tables / collapse NULL-in-unique duplicates.
--
-- Rows a legacy NULL made unplaceable (no organization, no branch) are skipped; the pre-flight
-- against every known database found none. The legacy tables are dropped in step 3.

-- 1. Products (ids preserved). `unit` → `unit_code` (blank = pcs); every copied product tracks
--    stock, which is what the old module did for all of them; status normalised.
INSERT INTO "retail_product" (
  "id", "organization_id", "category_id", "supplier_id", "name", "sku", "barcode", "description", "brand",
  "unit_code", "track_stock", "batch_tracking", "expiry_warn_days",
  "price_sale", "price_cost", "compare_at_price", "status",
  "on_sale", "mark_as_new", "mark_as_promotion", "is_recommended", "display_order",
  "tags", "branch_ids", "low_stock_threshold", "limit_selling_time", "selling_windows",
  "created_at", "updated_at", "deleted_at", "deleted_by"
)
SELECT
  p."id", p."organization_id", p."category_id", NULL, COALESCE(p."name", ''), p."sku", p."barcode", p."description", p."brand",
  COALESCE(NULLIF(btrim(p."unit"), ''), 'pcs'), TRUE, p."batch_tracking", p."expiry_warn_days",
  p."price_sale", p."price_cost", p."compare_at_price",
  CASE upper(COALESCE(p."status", 'ACTIVE'))
    WHEN 'INACTIVE' THEN 'INACTIVE'
    WHEN 'DRAFT' THEN 'DRAFT'
    ELSE 'ACTIVE'
  END,
  p."on_sale", p."mark_as_new", p."mark_as_promotion", p."is_recommended", p."display_order",
  COALESCE(p."tags", '{}'), COALESCE(p."branch_ids", '{}'), p."low_stock_threshold", p."limit_selling_time", p."selling_windows",
  p."created_at", p."updated_at", p."deleted_at", p."deleted_by"
FROM "modules_product" p
WHERE p."organization_id" IS NOT NULL;

-- 2. Variants (ids preserved). Org taken from the product when the variant row has none.
INSERT INTO "retail_variant" (
  "id", "organization_id", "retail_product_id", "name", "options", "sku", "barcode", "price_adjustment", "is_active",
  "created_at", "updated_at", "deleted_at"
)
SELECT
  v."id", COALESCE(v."organization_id", rp."organization_id"), v."modules_product_id", COALESCE(v."name", ''), COALESCE(v."options", '{}'::jsonb),
  NULL, NULL, v."price_adjustment", TRUE,
  v."created_at", v."updated_at", v."deleted_at"
FROM "modules_variant" v
JOIN "retail_product" rp ON rp."id" = v."modules_product_id";

-- 3. Media (ids preserved). Storage keys are unchanged (`org/{org}/products/{id}/…`).
INSERT INTO "retail_product_media" ("id", "organization_id", "retail_product_id", "file_id", "is_cover", "created_at", "updated_at")
SELECT m."id", COALESCE(m."organization_id", rp."organization_id"), m."modules_product_id", m."file_id", m."is_cover", m."created_at", m."updated_at"
FROM "modules_product_media" m
JOIN "retail_product" rp ON rp."id" = m."modules_product_id";

-- 4. Channel prices (fresh ids). The legacy unique treated NULL variant as distinct, so one cell
--    could hold several rows; the newest wins. NULL variant → the 0 sentinel.
INSERT INTO "retail_channel_price" (
  "organization_id", "retail_product_id", "retail_variant_id", "channel_id", "branch_id", "price", "is_available", "created_at", "updated_at"
)
SELECT DISTINCT ON (cp."modules_product_id", COALESCE(cp."modules_variant_id", 0), cp."channel_id", cp."branch_id")
  COALESCE(cp."organization_id", rp."organization_id"), cp."modules_product_id", COALESCE(cp."modules_variant_id", 0), cp."channel_id", cp."branch_id",
  cp."price", cp."is_available", cp."created_at", cp."updated_at"
FROM "modules_product_channel_price" cp
JOIN "retail_product" rp ON rp."id" = cp."modules_product_id"
WHERE cp."modules_variant_id" IS NULL OR EXISTS (SELECT 1 FROM "retail_variant" rv WHERE rv."id" = cp."modules_variant_id")
ORDER BY cp."modules_product_id", COALESCE(cp."modules_variant_id", 0), cp."channel_id", cp."branch_id", cp."updated_at" DESC, cp."id" DESC;

-- 5. Stock cells (fresh ids): the product's own counters (variant 0) plus each variant's.
INSERT INTO "retail_stock" ("organization_id", "retail_product_id", "retail_variant_id", "branch_id", "on_hand", "created_at", "updated_at")
SELECT COALESCE(s."organization_id", rp."organization_id"), s."modules_product_id", 0, s."branch_id", s."qty_on_hand", s."created_at", s."updated_at"
FROM "modules_product_stock_item" s
JOIN "retail_product" rp ON rp."id" = s."modules_product_id"
WHERE s."branch_id" IS NOT NULL AND s."deleted_at" IS NULL
ON CONFLICT ("retail_product_id", "retail_variant_id", "branch_id") DO NOTHING;

INSERT INTO "retail_stock" ("organization_id", "retail_product_id", "retail_variant_id", "branch_id", "on_hand", "created_at", "updated_at")
SELECT COALESCE(vs."organization_id", rp."organization_id"), COALESCE(vs."modules_product_id", rv."retail_product_id"), vs."modules_variant_id", vs."branch_id", vs."qty_on_hand", vs."created_at", vs."updated_at"
FROM "modules_variant_stock_item" vs
JOIN "retail_variant" rv ON rv."id" = vs."modules_variant_id"
JOIN "retail_product" rp ON rp."id" = COALESCE(vs."modules_product_id", rv."retail_product_id")
WHERE vs."branch_id" IS NOT NULL AND vs."deleted_at" IS NULL
ON CONFLICT ("retail_product_id", "retail_variant_id", "branch_id") DO NOTHING;

-- 6. Lots (ids preserved).
INSERT INTO "retail_stock_lot" (
  "id", "organization_id", "retail_product_id", "retail_variant_id", "branch_id", "batch_no", "manufacturing_date", "expiry_date",
  "qty_received", "qty_remaining", "unit_cost", "supplier_id", "received_at", "status", "document_id", "notes", "created_by",
  "created_at", "updated_at", "deleted_at"
)
SELECT
  b."id", COALESCE(b."organization_id", rp."organization_id"), b."modules_product_id", COALESCE(b."modules_variant_id", 0), b."branch_id", b."batch_no", b."manufacturing_date", b."expiry_date",
  b."qty_received", b."qty_remaining", b."unit_cost", b."supplier_id", b."received_at", b."status", NULL, b."notes", b."created_by",
  b."created_at", b."updated_at", b."deleted_at"
FROM "modules_product_batch" b
JOIN "retail_product" rp ON rp."id" = b."modules_product_id"
WHERE b."branch_id" IS NOT NULL;

-- 7. Movements (ids preserved). `reference` is copied VERBATIM — it is the sale/void idempotency
--    key. The legacy free-text `type` becomes the retail ledger type and is kept as `reason_code`.
INSERT INTO "retail_stock_movement" (
  "id", "organization_id", "retail_product_id", "retail_variant_id", "branch_id", "qty", "qty_after", "type", "reason_code", "unit_cost",
  "lot_id", "document_id", "reference", "note", "created_by", "created_at"
)
SELECT
  m."id", COALESCE(m."organization_id", rp."organization_id"), m."modules_product_id", COALESCE(m."modules_variant_id", 0), m."branch_id", COALESCE(m."qty", 0), NULL,
  CASE
    WHEN m."type" = 'sale' THEN 'SALE'
    WHEN m."type" = 'refund' THEN 'SALE_REFUND'
    WHEN m."type" IN ('void', 'void_line', 'cancel', 'combo_replace', 'void_combo', 'portion_void') THEN 'SALE_VOID'
    WHEN m."type" IN ('RECOUNT_CORRECTION', 'RECOUNT') THEN 'COUNT'
    WHEN m."type" = 'RECEIVE' AND m."reference" LIKE 'INIT-%' THEN 'OPENING'
    WHEN m."type" = 'RECEIVE' THEN 'RECEIVE'
    WHEN m."type" IN ('DAMAGE', 'LOSS') THEN 'WRITE_OFF'
    ELSE 'ADJUST'
  END,
  m."type", NULL,
  m."modules_product_batch_id", NULL, m."reference", m."note", m."created_by", m."created_at"
FROM "modules_product_stock_movement" m
JOIN "retail_product" rp ON rp."id" = m."modules_product_id"
WHERE m."branch_id" IS NOT NULL;

-- 8. Order-line links (ids preserved). Sold by the unit: `pack_qty 1`, `base_qty = quantity`.
INSERT INTO "sale_order_line_retail_product" (
  "id", "sale_order_line_id", "retail_product_id", "retail_variant_id", "retail_pack_id", "pack_qty", "base_qty", "created_at", "updated_at"
)
SELECT
  l."id", l."sale_order_line_id",
  CASE WHEN EXISTS (SELECT 1 FROM "retail_product" rp WHERE rp."id" = l."modules_product_id") THEN l."modules_product_id" ELSE NULL END,
  COALESCE(sol."variant_id", 0), NULL, 1, COALESCE(sol."quantity", 0), l."created_at", l."updated_at"
FROM "sale_order_line_modules_product" l
JOIN "sale_order_line" sol ON sol."id" = l."sale_order_line_id"
WHERE l."sale_order_line_id" IS NOT NULL AND l."deleted_at" IS NULL;

-- 9. Translations follow their rows.
UPDATE "entity_translation" SET "entity_type" = 'retail_product' WHERE "entity_type" = 'modules_product';
UPDATE "entity_translation" SET "entity_type" = 'retail_variant' WHERE "entity_type" = 'modules_variant';

-- 10. Sequences past the preserved ids.
SELECT setval(pg_get_serial_sequence('"retail_product"', 'id'), COALESCE((SELECT MAX("id") FROM "retail_product"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"retail_variant"', 'id'), COALESCE((SELECT MAX("id") FROM "retail_variant"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"retail_product_media"', 'id'), COALESCE((SELECT MAX("id") FROM "retail_product_media"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"retail_stock_lot"', 'id'), COALESCE((SELECT MAX("id") FROM "retail_stock_lot"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"retail_stock_movement"', 'id'), COALESCE((SELECT MAX("id") FROM "retail_stock_movement"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"sale_order_line_retail_product"', 'id'), COALESCE((SELECT MAX("id") FROM "sale_order_line_retail_product"), 0) + 1, false);
