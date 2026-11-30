-- CreateTable
CREATE TABLE "modules_equipment_damage" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "equipment_id" BIGINT NOT NULL,
    "assignment_id" BIGINT,
    "line_id" BIGINT,
    "quantity" INTEGER NOT NULL,
    "qty_quarantined" INTEGER NOT NULL DEFAULT 0,
    "damage_type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "occurred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reported_by_user_id" BIGINT,
    "reported_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "responsible_user_id" BIGINT,
    "needs_return" BOOLEAN NOT NULL DEFAULT false,
    "condition_before" INTEGER,
    "condition_after" INTEGER,
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "est_repair_cost" INTEGER,
    "est_replacement_cost" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'REPORTED',
    "decision" TEXT,
    "decided_by_user_id" BIGINT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "loss_amount" INTEGER,
    "loss_base" INTEGER,
    "maintenance_id" BIGINT,
    "replacement_id" BIGINT,
    "resolved_at" TIMESTAMP(3),
    "cancelled_by_user_id" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_damage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_maintenance" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "equipment_id" BIGINT NOT NULL,
    "damage_id" BIGINT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SCHEDULED',
    "from_bucket" TEXT NOT NULL DEFAULT 'available',
    "result" TEXT,
    "provider_kind" TEXT NOT NULL DEFAULT 'INTERNAL',
    "technician_user_id" BIGINT,
    "supplier_id" BIGINT,
    "vendor_name" TEXT,
    "scheduled_for" TIMESTAMP(3),
    "takes_out_of_service" BOOLEAN NOT NULL DEFAULT true,
    "started_by_user_id" BIGINT,
    "started_at" TIMESTAMP(3),
    "completed_by_user_id" BIGINT,
    "completed_at" TIMESTAMP(3),
    "cancelled_by_user_id" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "condition_before" INTEGER,
    "condition_after" INTEGER,
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "cost_estimate" INTEGER,
    "cost_actual" INTEGER,
    "cost_actual_base" INTEGER,
    "settled_via" TEXT,
    "warranty_claim" BOOLEAN NOT NULL DEFAULT false,
    "next_due_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_maintenance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_replacement" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "old_equipment_id" BIGINT NOT NULL,
    "new_equipment_id" BIGINT,
    "damage_id" BIGINT,
    "quantity" INTEGER NOT NULL DEFAULT 1,
    "reason" TEXT,
    "status" TEXT NOT NULL DEFAULT 'PROPOSED',
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "cost_estimate" INTEGER,
    "cost_actual" INTEGER,
    "cost_actual_base" INTEGER,
    "settled_via" TEXT,
    "supplier_id" BIGINT,
    "responsible_user_id" BIGINT,
    "proposed_by_user_id" BIGINT,
    "proposed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_user_id" BIGINT,
    "approved_at" TIMESTAMP(3),
    "approval_note" TEXT,
    "rejected_by_user_id" BIGINT,
    "rejected_at" TIMESTAMP(3),
    "reject_reason" TEXT,
    "cancelled_by_user_id" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "completed_by_user_id" BIGINT,
    "completed_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_replacement_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_equipment_damage_organization_id_branch_id_status_idx" ON "modules_equipment_damage"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_damage_organization_id_equipment_id_statu_idx" ON "modules_equipment_damage"("organization_id", "equipment_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_damage_equipment_id_idx" ON "modules_equipment_damage"("equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_damage_assignment_id_idx" ON "modules_equipment_damage"("assignment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_damage_reference_idx" ON "modules_equipment_damage" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_damage_organization_id_reference_key" ON "modules_equipment_damage"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_damage_organization_id_client_ref_key" ON "modules_equipment_damage"("organization_id", "client_ref");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_organization_id_branch_id_sta_idx" ON "modules_equipment_maintenance"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_organization_id_equipment_id__idx" ON "modules_equipment_maintenance"("organization_id", "equipment_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_organization_id_status_schedu_idx" ON "modules_equipment_maintenance"("organization_id", "status", "scheduled_for");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_equipment_id_idx" ON "modules_equipment_maintenance"("equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_damage_id_idx" ON "modules_equipment_maintenance"("damage_id");

-- CreateIndex
CREATE INDEX "modules_equipment_maintenance_reference_idx" ON "modules_equipment_maintenance" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_maintenance_organization_id_reference_key" ON "modules_equipment_maintenance"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_maintenance_organization_id_client_ref_key" ON "modules_equipment_maintenance"("organization_id", "client_ref");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_organization_id_branch_id_sta_idx" ON "modules_equipment_replacement"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_organization_id_old_equipment_idx" ON "modules_equipment_replacement"("organization_id", "old_equipment_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_old_equipment_id_idx" ON "modules_equipment_replacement"("old_equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_new_equipment_id_idx" ON "modules_equipment_replacement"("new_equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_damage_id_idx" ON "modules_equipment_replacement"("damage_id");

-- CreateIndex
CREATE INDEX "modules_equipment_replacement_reference_idx" ON "modules_equipment_replacement" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_replacement_organization_id_reference_key" ON "modules_equipment_replacement"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_replacement_organization_id_client_ref_key" ON "modules_equipment_replacement"("organization_id", "client_ref");

-- AddForeignKey
ALTER TABLE "modules_equipment_damage" ADD CONSTRAINT "modules_equipment_damage_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_maintenance" ADD CONSTRAINT "modules_equipment_maintenance_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_replacement" ADD CONSTRAINT "modules_equipment_replacement_old_equipment_id_fkey" FOREIGN KEY ("old_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_replacement" ADD CONSTRAINT "modules_equipment_replacement_new_equipment_id_fkey" FOREIGN KEY ("new_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Row invariants the schema language cannot express — hand-written (Prisma has no CHECK syntax), §4.4.
-- A damage report never quarantines more units than it covers (and never a negative number).
ALTER TABLE "modules_equipment_damage" ADD CONSTRAINT "modules_equipment_damage_qty_chk"
  CHECK (quantity > 0 AND qty_quarantined >= 0 AND qty_quarantined <= quantity);

-- A job draws from `available` (a proactive job) or `damaged` (routed by a damage decision) — no
-- other bucket is ever a maintenance source (MAINTENANCE_START_ALLOWED_FROM).
ALTER TABLE "modules_equipment_maintenance" ADD CONSTRAINT "modules_equipment_maintenance_qty_chk"
  CHECK (quantity > 0 AND from_bucket IN ('available', 'damaged'));

ALTER TABLE "modules_equipment_replacement" ADD CONSTRAINT "modules_equipment_replacement_qty_chk"
  CHECK (quantity > 0);
