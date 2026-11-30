
-- CreateTable
CREATE TABLE "modules_equipment_assignment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "kind" TEXT NOT NULL DEFAULT 'ISSUE',
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
    "holder_user_id" BIGINT,
    "purpose" TEXT,
    "expected_return_at" TIMESTAMP(3),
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
    "issued_by_user_id" BIGINT,
    "issued_at" TIMESTAMP(3),
    "acknowledged_at" TIMESTAMP(3),
    "acknowledged_by_user_id" BIGINT,
    "acknowledged_via" TEXT,
    "return_requested_at" TIMESTAMP(3),
    "return_requested_by_user_id" BIGINT,
    "return_request_reason" TEXT,
    "last_returned_at" TIMESTAMP(3),
    "last_received_by_user_id" BIGINT,
    "closed_at" TIMESTAMP(3),
    "extended_count" INTEGER NOT NULL DEFAULT 0,
    "overdue_notified_at" TIMESTAMP(3),
    "notes" TEXT,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_assignment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_assignment_line" (
    "id" BIGSERIAL NOT NULL,
    "assignment_id" BIGINT NOT NULL,
    "equipment_id" BIGINT NOT NULL,
    "quantity" INTEGER NOT NULL,
    "qty_returned" INTEGER NOT NULL DEFAULT 0,
    "qty_damaged" INTEGER NOT NULL DEFAULT 0,
    "qty_missing" INTEGER NOT NULL DEFAULT 0,
    "qty_inspected" INTEGER NOT NULL DEFAULT 0,
    "condition_out" INTEGER,
    "condition_in" INTEGER,
    "note" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_equipment_assignment_line_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_organization_id_branch_id_stat_idx" ON "modules_equipment_assignment"("organization_id", "branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_organization_id_holder_user_id_idx" ON "modules_equipment_assignment"("organization_id", "holder_user_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_organization_id_kind_status_ex_idx" ON "modules_equipment_assignment"("organization_id", "kind", "status", "expected_return_at");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_reference_idx" ON "modules_equipment_assignment" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_assignment_organization_id_reference_key" ON "modules_equipment_assignment"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_assignment_organization_id_client_ref_key" ON "modules_equipment_assignment"("organization_id", "client_ref");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_line_assignment_id_idx" ON "modules_equipment_assignment_line"("assignment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_line_equipment_id_idx" ON "modules_equipment_assignment_line"("equipment_id");

-- AddForeignKey
ALTER TABLE "modules_equipment_assignment_line" ADD CONSTRAINT "modules_equipment_assignment_line_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "modules_equipment_assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_assignment_line" ADD CONSTRAINT "modules_equipment_assignment_line_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- BR: quantity > 0; returned+damaged+missing can never exceed the line's quantity; inspected
-- units are a subset of returned ones. Hand-written (Prisma has no CHECK syntax) — see §4.4.
ALTER TABLE "modules_equipment_assignment_line" ADD CONSTRAINT "modules_equipment_assignment_line_qty_chk"
  CHECK (quantity > 0 AND qty_returned + qty_damaged + qty_missing <= quantity AND qty_inspected <= qty_returned);

