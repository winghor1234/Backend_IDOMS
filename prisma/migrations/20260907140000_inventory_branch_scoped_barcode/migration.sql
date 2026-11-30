-- Branch-scope inventory barcode uniqueness.
--
-- A multi-branch inventory item is one `modules_inventory` row per branch, deliberately
-- sharing ONE barcode across those rows (see `extra_branch_stock` in inventories.schema.ts) so
-- a single scan resolves to "this item" regardless of which branch's row it lands on. That only
-- works if the same code is free to reuse at a DIFFERENT branch — today's org-wide unique index
-- forbids it outright.
--
-- `@@unique` on this model was originally emitted as a bare unique INDEX (not a table
-- CONSTRAINT) — `DROP INDEX` / `CREATE UNIQUE INDEX` matches that, not `ALTER TABLE ...
-- CONSTRAINT`.
DROP INDEX "modules_inventory_organization_id_barcode_key";

CREATE UNIQUE INDEX "modules_inventory_organization_id_branch_id_barcode_key" ON "modules_inventory"("organization_id", "branch_id", "barcode");

-- Sibling lookups (GET one item's `sibling_branches`, the Excel/photo import barcode indexes,
-- the menu cost-recipe importer) still search by (org, barcode) org-wide, so keep that access
-- path indexed even though it is no longer the unique index.
CREATE INDEX "modules_inventory_organization_id_barcode_idx" ON "modules_inventory"("organization_id", "barcode");
