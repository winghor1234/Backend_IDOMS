-- CreateTable
CREATE TABLE "modules_gas_cylinder" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "equipment_id" BIGINT NOT NULL,
    "gas_type" TEXT NOT NULL DEFAULT 'LPG',
    "capacity_kg" DOUBLE PRECISION NOT NULL,
    "tare_weight_kg" DOUBLE PRECISION,
    "level_percent" INTEGER NOT NULL DEFAULT 100,
    "last_refill_at" TIMESTAMP(3),
    "safety_test_due_at" DATE,
    "safety_alerted_for" DATE,
    "low_alerted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_gas_cylinder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_gas_usage" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "cylinder_equipment_id" BIGINT NOT NULL,
    "connected_to_equipment_id" BIGINT,
    "location_label" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "connected_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "connected_by_user_id" BIGINT,
    "start_level_percent" INTEGER NOT NULL,
    "disconnected_at" TIMESTAMP(3),
    "disconnected_by_user_id" BIGINT,
    "end_level_percent" INTEGER,
    "capacity_kg" DOUBLE PRECISION NOT NULL,
    "kg_used" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_gas_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_gas_refill" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "branch_id" BIGINT,
    "cylinder_equipment_id" BIGINT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'REFILL',
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "supplier_id" BIGINT,
    "invoice_no" TEXT,
    "level_before_percent" INTEGER,
    "amount_kg" DOUBLE PRECISION,
    "level_after_percent" INTEGER,
    "exchanged_serial" TEXT,
    "exchanged_tare_weight_kg" DOUBLE PRECISION,
    "exchanged_safety_test_due" DATE,
    "currency_code" VARCHAR(3),
    "exchange_rate" DECIMAL(18,9),
    "cost_amount" INTEGER,
    "cost_base" INTEGER,
    "settled_via" TEXT,
    "notes" TEXT,
    "requested_by_user_id" BIGINT,
    "requested_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_by_user_id" BIGINT,
    "approved_at" TIMESTAMP(3),
    "approval_note" TEXT,
    "rejected_by_user_id" BIGINT,
    "rejected_at" TIMESTAMP(3),
    "reject_reason" TEXT,
    "cancelled_by_user_id" BIGINT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "sent_by_user_id" BIGINT,
    "sent_at" TIMESTAMP(3),
    "received_by_user_id" BIGINT,
    "received_at" TIMESTAMP(3),
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_gas_refill_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "modules_gas_cylinder_equipment_id_key" ON "modules_gas_cylinder"("equipment_id");

-- CreateIndex
CREATE INDEX "modules_gas_cylinder_organization_id_idx" ON "modules_gas_cylinder"("organization_id");

-- CreateIndex
CREATE INDEX "modules_gas_cylinder_organization_id_safety_test_due_at_idx" ON "modules_gas_cylinder"("organization_id", "safety_test_due_at");

-- CreateIndex
CREATE INDEX "modules_gas_usage_organization_id_branch_id_connected_at_idx" ON "modules_gas_usage"("organization_id", "branch_id", "connected_at");

-- CreateIndex
CREATE INDEX "modules_gas_usage_cylinder_equipment_id_status_idx" ON "modules_gas_usage"("cylinder_equipment_id", "status");

-- CreateIndex
CREATE INDEX "modules_gas_usage_connected_to_equipment_id_idx" ON "modules_gas_usage"("connected_to_equipment_id");

-- CreateIndex
CREATE INDEX "modules_gas_refill_organization_id_branch_id_received_at_idx" ON "modules_gas_refill"("organization_id", "branch_id", "received_at");

-- CreateIndex
CREATE INDEX "modules_gas_refill_cylinder_equipment_id_received_at_idx" ON "modules_gas_refill"("cylinder_equipment_id", "received_at");

-- CreateIndex
CREATE INDEX "modules_gas_refill_organization_id_supplier_id_received_at_idx" ON "modules_gas_refill"("organization_id", "supplier_id", "received_at");

-- CreateIndex
CREATE INDEX "modules_gas_refill_organization_id_status_idx" ON "modules_gas_refill"("organization_id", "status");

-- CreateIndex
CREATE INDEX "modules_gas_refill_reference_idx" ON "modules_gas_refill" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_gas_refill_organization_id_reference_key" ON "modules_gas_refill"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_gas_refill_organization_id_client_ref_key" ON "modules_gas_refill"("organization_id", "client_ref");

-- AddForeignKey
ALTER TABLE "modules_gas_cylinder" ADD CONSTRAINT "modules_gas_cylinder_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_gas_usage" ADD CONSTRAINT "modules_gas_usage_cylinder_equipment_id_fkey" FOREIGN KEY ("cylinder_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_gas_usage" ADD CONSTRAINT "modules_gas_usage_connected_to_equipment_id_fkey" FOREIGN KEY ("connected_to_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_gas_refill" ADD CONSTRAINT "modules_gas_refill_cylinder_equipment_id_fkey" FOREIGN KEY ("cylinder_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Row invariants the schema language cannot express — hand-written (Prisma has no CHECK syntax and does
-- not model partial indexes), design §4.4 / BR14 / BR18.

-- A cylinder's level is a percentage of a real capacity; a tare weight is a weight.
ALTER TABLE "modules_gas_cylinder" ADD CONSTRAINT "modules_gas_cylinder_level_chk"
  CHECK (level_percent BETWEEN 0 AND 100 AND capacity_kg > 0 AND (tare_weight_kg IS NULL OR tare_weight_kg >= 0));

-- BR18: a cylinder is connected at most once at a time. The service checks first and answers with a
-- readable 409; this index is what makes two devices pressing "Connect" at the same moment safe.
CREATE UNIQUE INDEX "modules_gas_usage_one_open_idx" ON "modules_gas_usage"("cylinder_equipment_id") WHERE status = 'OPEN';

-- A session is a real stretch of time between two readings; a closed one always says when and how full.
ALTER TABLE "modules_gas_usage" ADD CONSTRAINT "modules_gas_usage_chk"
  CHECK (start_level_percent BETWEEN 0 AND 100
    AND (end_level_percent IS NULL OR end_level_percent BETWEEN 0 AND 100)
    AND capacity_kg > 0
    AND (kg_used IS NULL OR kg_used >= 0)
    AND (status <> 'CLOSED' OR (disconnected_at IS NOT NULL AND end_level_percent IS NOT NULL)));

-- One refill in flight per cylinder: it cannot be requested twice, nor sent while another is out.
CREATE UNIQUE INDEX "modules_gas_refill_one_open_idx" ON "modules_gas_refill"("cylinder_equipment_id")
  WHERE status IN ('REQUESTED', 'APPROVED', 'SENT') AND deleted_at IS NULL;

ALTER TABLE "modules_gas_refill" ADD CONSTRAINT "modules_gas_refill_chk"
  CHECK ((level_before_percent IS NULL OR level_before_percent BETWEEN 0 AND 100)
    AND (level_after_percent IS NULL OR level_after_percent BETWEEN 0 AND 100)
    AND (amount_kg IS NULL OR amount_kg >= 0)
    AND (cost_amount IS NULL OR cost_amount >= 0));
