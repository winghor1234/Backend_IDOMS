-- Equipment & gas management — migration #1: config + register + ledger.
--
-- Bucket-based custody tracking for physical assets. `modules_equipment.quantity` always
-- equals the sum of its eight `qty_*` bucket columns (`modules_equipment_state_chk` below);
-- a UNIT row's one occupied bucket IS its state, a BULK row shows a stacked breakdown.
-- `modules_equipment_event` is this feature's append-only ledger — one row per state change,
-- made immutable by the trigger below rather than by convention alone. Assignment, transfer,
-- damage, maintenance, replacement and gas-cylinder tables follow in later migrations once
-- this core exists; nothing here backfills, since every table is brand new.

-- CreateTable
CREATE TABLE "modules_equipment_category" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "parent_id" BIGINT,
    "section" TEXT NOT NULL DEFAULT 'EQUIPMENT',
    "code" TEXT NOT NULL,
    "name" TEXT,
    "icon" TEXT,
    "color" VARCHAR(7),
    "tag_prefix" VARCHAR(6),
    "default_tracking_mode" TEXT NOT NULL DEFAULT 'UNIT',
    "default_inspection_interval_days" INTEGER,
    "default_maintenance_interval_days" INTEGER,
    "allow_self_request" BOOLEAN NOT NULL DEFAULT false,
    "is_gas_appliance" BOOLEAN NOT NULL DEFAULT false,
    "is_system" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_category_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_condition_level" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "code" TEXT NOT NULL,
    "name" TEXT,
    "min_percent" INTEGER NOT NULL,
    "default_percent" INTEGER NOT NULL,
    "color" VARCHAR(7) NOT NULL,
    "is_issuable" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_condition_level_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_settings" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "issue_requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "checkout_requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "transfer_requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "replacement_requires_approval" BOOLEAN NOT NULL DEFAULT true,
    "refill_requires_approval" BOOLEAN NOT NULL DEFAULT false,
    "return_requires_inspection" BOOLEAN NOT NULL DEFAULT false,
    "damage_requires_photo" BOOLEAN NOT NULL DEFAULT true,
    "allow_self_approval" BOOLEAN NOT NULL DEFAULT false,
    "overdue_grace_minutes" INTEGER NOT NULL DEFAULT 0,
    "warranty_alert_days" INTEGER NOT NULL DEFAULT 30,
    "care_alert_days" INTEGER NOT NULL DEFAULT 7,
    "gas_low_threshold_percent" INTEGER NOT NULL DEFAULT 20,
    "gas_full_threshold_percent" INTEGER NOT NULL DEFAULT 95,
    "notify_approvers" BOOLEAN NOT NULL DEFAULT true,
    "notify_overdue" BOOLEAN NOT NULL DEFAULT true,
    "notify_low_gas" BOOLEAN NOT NULL DEFAULT true,
    "notify_care_due" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "category_id" BIGINT,
    "kind" TEXT NOT NULL DEFAULT 'ITEM',
    "tracking_mode" TEXT NOT NULL DEFAULT 'UNIT',
    "code" TEXT NOT NULL,
    "family_key" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "unit" TEXT NOT NULL DEFAULT 'pcs',
    "serial_number" TEXT,
    "barcode" TEXT,
    "brand" TEXT,
    "model" TEXT,
    "location_label" TEXT,
    "holder_user_id" BIGINT,
    "last_holder_user_id" BIGINT,
    "lifecycle_status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "qty_available" INTEGER NOT NULL DEFAULT 0,
    "qty_in_use" INTEGER NOT NULL DEFAULT 0,
    "qty_off_site" INTEGER NOT NULL DEFAULT 0,
    "qty_in_transit" INTEGER NOT NULL DEFAULT 0,
    "qty_awaiting_inspection" INTEGER NOT NULL DEFAULT 0,
    "qty_in_repair" INTEGER NOT NULL DEFAULT 0,
    "qty_damaged" INTEGER NOT NULL DEFAULT 0,
    "qty_missing" INTEGER NOT NULL DEFAULT 0,
    "condition_percent" INTEGER,
    "condition_updated_at" TIMESTAMP(3),
    "inspection_interval_days" INTEGER,
    "last_inspected_at" TIMESTAMP(3),
    "next_inspection_due_at" TIMESTAMP(3),
    "inspection_alerted_for" TIMESTAMP(3),
    "maintenance_interval_days" INTEGER,
    "last_maintenance_at" TIMESTAMP(3),
    "next_maintenance_due_at" TIMESTAMP(3),
    "maintenance_alerted_for" TIMESTAMP(3),
    "purchase_date" DATE,
    "purchase_price" INTEGER,
    "purchase_currency" VARCHAR(3),
    "purchase_exchange_rate" DECIMAL(18,9),
    "purchase_price_base" INTEGER,
    "supplier_id" BIGINT,
    "warranty_until" DATE,
    "warranty_terms" TEXT,
    "warranty_alerted_at" TIMESTAMP(3),
    "checkout_allowed" BOOLEAN NOT NULL DEFAULT false,
    "checkout_deposit" INTEGER,
    "replaces_equipment_id" BIGINT,
    "disposed_at" TIMESTAMP(3),
    "disposed_by_user_id" BIGINT,
    "disposed_reason" TEXT,
    "notes" TEXT,
    "created_by_user_id" BIGINT,
    "updated_by_user_id" BIGINT,
    "deleted_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_event" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "equipment_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "type" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "actor_user_id" BIGINT,
    "quantity" INTEGER,
    "from_bucket" TEXT,
    "to_bucket" TEXT,
    "condition_before" INTEGER,
    "condition_after" INTEGER,
    "condition_code" TEXT,
    "holder_before_user_id" BIGINT,
    "holder_after_user_id" BIGINT,
    "from_branch_id" BIGINT,
    "to_branch_id" BIGINT,
    "location_before" TEXT,
    "location_after" TEXT,
    "document_kind" TEXT,
    "document_id" BIGINT,
    "document_ref" TEXT,
    "gas_level_before" INTEGER,
    "gas_level_after" INTEGER,
    "gas_kg" DOUBLE PRECISION,
    "reason" TEXT,
    "note" TEXT,
    "payload" JSONB,
    "client_action_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_equipment_event_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_attachment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "file_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "equipment_id" BIGINT,
    "event_id" BIGINT,
    "document_kind" TEXT,
    "document_id" BIGINT,
    "payment_id" BIGINT,
    "purpose" TEXT NOT NULL DEFAULT 'OTHER',
    "media_type" TEXT NOT NULL DEFAULT 'IMAGE',
    "caption" TEXT,
    "taken_at" TIMESTAMP(3),
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "uploaded_by_user_id" BIGINT,
    "linked_at" TIMESTAMP(3),
    "deleted_by_user_id" BIGINT,
    "delete_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_attachment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_equipment_category_organization_id_section_is_activ_idx" ON "modules_equipment_category"("organization_id", "section", "is_active");

-- CreateIndex
CREATE INDEX "modules_equipment_category_parent_id_idx" ON "modules_equipment_category"("parent_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_category_organization_id_code_key" ON "modules_equipment_category"("organization_id", "code");

-- CreateIndex
CREATE INDEX "modules_equipment_condition_level_organization_id_min_perce_idx" ON "modules_equipment_condition_level"("organization_id", "min_percent");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_condition_level_organization_id_code_key" ON "modules_equipment_condition_level"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_settings_organization_id_key" ON "modules_equipment_settings"("organization_id");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_branch_id_lifecycle_statu_idx" ON "modules_equipment"("organization_id", "branch_id", "lifecycle_status");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_category_id_idx" ON "modules_equipment"("organization_id", "category_id");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_holder_user_id_idx" ON "modules_equipment"("organization_id", "holder_user_id");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_barcode_idx" ON "modules_equipment"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_serial_number_idx" ON "modules_equipment"("organization_id", "serial_number");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_next_inspection_due_at_idx" ON "modules_equipment"("organization_id", "next_inspection_due_at");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_next_maintenance_due_at_idx" ON "modules_equipment"("organization_id", "next_maintenance_due_at");

-- CreateIndex
CREATE INDEX "modules_equipment_organization_id_warranty_until_idx" ON "modules_equipment"("organization_id", "warranty_until");

-- CreateIndex
CREATE INDEX "modules_equipment_category_id_idx" ON "modules_equipment"("category_id");

-- CreateIndex
CREATE INDEX "modules_equipment_replaces_equipment_id_idx" ON "modules_equipment"("replaces_equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_name_code_serial_number_idx" ON "modules_equipment" USING GIN ("name" gin_trgm_ops, "code" gin_trgm_ops, "serial_number" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_organization_id_code_key" ON "modules_equipment"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_organization_id_branch_id_family_key_key" ON "modules_equipment"("organization_id", "branch_id", "family_key");

-- CreateIndex
CREATE INDEX "modules_equipment_event_equipment_id_occurred_at_idx" ON "modules_equipment_event"("equipment_id", "occurred_at");

-- CreateIndex
CREATE INDEX "modules_equipment_event_organization_id_occurred_at_idx" ON "modules_equipment_event"("organization_id", "occurred_at");

-- CreateIndex
CREATE INDEX "modules_equipment_event_organization_id_document_kind_docum_idx" ON "modules_equipment_event"("organization_id", "document_kind", "document_id");

-- CreateIndex
CREATE INDEX "modules_equipment_event_document_kind_document_id_client_ac_idx" ON "modules_equipment_event"("document_kind", "document_id", "client_action_id");

-- CreateIndex
CREATE INDEX "modules_equipment_event_organization_id_branch_id_type_occu_idx" ON "modules_equipment_event"("organization_id", "branch_id", "type", "occurred_at");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_event_equipment_id_client_action_id_key" ON "modules_equipment_event"("equipment_id", "client_action_id");

-- CreateIndex
CREATE INDEX "modules_equipment_attachment_equipment_id_purpose_idx" ON "modules_equipment_attachment"("equipment_id", "purpose");

-- CreateIndex
CREATE INDEX "modules_equipment_attachment_event_id_idx" ON "modules_equipment_attachment"("event_id");

-- CreateIndex
CREATE INDEX "modules_equipment_attachment_organization_id_document_kind__idx" ON "modules_equipment_attachment"("organization_id", "document_kind", "document_id");

-- CreateIndex
CREATE INDEX "modules_equipment_attachment_organization_id_status_created_idx" ON "modules_equipment_attachment"("organization_id", "status", "created_at");

-- AddForeignKey
ALTER TABLE "modules_equipment_category" ADD CONSTRAINT "modules_equipment_category_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "modules_equipment_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment" ADD CONSTRAINT "modules_equipment_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "modules_equipment_category"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment" ADD CONSTRAINT "modules_equipment_replaces_equipment_id_fkey" FOREIGN KEY ("replaces_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_event" ADD CONSTRAINT "modules_equipment_event_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_attachment" ADD CONSTRAINT "modules_equipment_attachment_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_attachment" ADD CONSTRAINT "modules_equipment_attachment_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "modules_equipment_event"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written (Prisma ignores CHECKs and triggers at diff time) ────────────────────────────

-- Every row-level invariant the ledger writer depends on, in one constraint so no write path
-- (present or future) can leave a row in a state the rest of the feature doesn't expect:
--  * all eight buckets are non-negative and sum to `quantity` (the one column every dashboard
--    count and bucket move is checked against);
--  * a UNIT row is exactly quantity 1 while ACTIVE, and exactly 0 once disposed — a UNIT never
--    partially exists;
--  * `holder_user_id` is only ever set on a UNIT row, and only while that unit is in_use or
--    off_site (the two "held" buckets) — a held BULK row or a held-but-available UNIT is a
--    contradiction the ledger writer must never produce;
--  * a gas cylinder is always tracked as a UNIT (BULK gas makes no sense — a cylinder is one
--    physical object);
--  * `condition_percent` is BULK-free and UNIT-bounded: BULK rows show a derived health % from
--    their buckets instead (D10), never a stored one.
ALTER TABLE "modules_equipment" ADD CONSTRAINT "modules_equipment_state_chk" CHECK (
  "qty_available" >= 0 AND "qty_in_use" >= 0 AND "qty_off_site" >= 0 AND "qty_in_transit" >= 0
  AND "qty_awaiting_inspection" >= 0 AND "qty_in_repair" >= 0 AND "qty_damaged" >= 0 AND "qty_missing" >= 0
  AND "quantity" = "qty_available" + "qty_in_use" + "qty_off_site" + "qty_in_transit"
    + "qty_awaiting_inspection" + "qty_in_repair" + "qty_damaged" + "qty_missing"
  AND ("tracking_mode" <> 'UNIT' OR ("lifecycle_status" = 'ACTIVE' AND "quantity" = 1) OR ("lifecycle_status" <> 'ACTIVE' AND "quantity" = 0))
  AND ("holder_user_id" IS NULL OR ("tracking_mode" = 'UNIT' AND "qty_in_use" + "qty_off_site" = 1))
  AND ("kind" <> 'GAS_CYLINDER' OR "tracking_mode" = 'UNIT')
  AND ("condition_percent" IS NULL OR ("tracking_mode" = 'UNIT' AND "condition_percent" BETWEEN 0 AND 100))
);

-- The ledger is append-only by contract (`ledger.guard.test.ts` pins that only `EQ/ledger/`
-- inserts it), and this trigger turns that contract into a DB guarantee: no later refactor,
-- migration, or manual `UPDATE` can silently rewrite history. DELETE stays possible — the Trash
-- purge of a CREATED-only item (BR10) deletes that lone event before the item row itself.
CREATE FUNCTION "modules_equipment_event_immutable"() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'modules_equipment_event is append-only';
END;
$$;

CREATE TRIGGER "modules_equipment_event_no_update"
  BEFORE UPDATE ON "modules_equipment_event"
  FOR EACH ROW EXECUTE FUNCTION "modules_equipment_event_immutable"();

