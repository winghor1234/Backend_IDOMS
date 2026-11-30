-- AlterTable
ALTER TABLE "modules_equipment_assignment" ADD COLUMN     "borrower_customer_id" BIGINT,
ADD COLUMN     "borrower_id_note" TEXT,
ADD COLUMN     "borrower_name" TEXT,
ADD COLUMN     "borrower_phone" TEXT,
ADD COLUMN     "currency_code" VARCHAR(3),
ADD COLUMN     "deposit_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "destination" TEXT,
ADD COLUMN     "exchange_rate" DECIMAL(18,9),
ADD COLUMN     "fee_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "payment_status" TEXT NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN     "responsible_user_id" BIGINT;

-- CreateTable
CREATE TABLE "modules_equipment_transfer" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "reference" TEXT NOT NULL,
    "client_ref" TEXT,
    "from_branch_id" BIGINT NOT NULL,
    "to_branch_id" BIGINT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'REQUESTED',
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
    "receive_note" TEXT,
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "modules_equipment_transfer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_transfer_line" (
    "id" BIGSERIAL NOT NULL,
    "transfer_id" BIGINT NOT NULL,
    "equipment_id" BIGINT NOT NULL,
    "destination_equipment_id" BIGINT,
    "quantity" INTEGER NOT NULL,
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "qty_damaged" INTEGER NOT NULL DEFAULT 0,
    "qty_missing" INTEGER NOT NULL DEFAULT 0,
    "condition_sent" INTEGER,
    "condition_received" INTEGER,
    "note" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_equipment_transfer_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "modules_equipment_payment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT,
    "branch_id" BIGINT,
    "assignment_id" BIGINT NOT NULL,
    "damage_id" BIGINT,
    "kind" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL,
    "exchange_rate" DECIMAL(18,9),
    "amount_base" INTEGER,
    "settled_via" TEXT,
    "paid_at" TIMESTAMP(3) NOT NULL,
    "reference_no" TEXT,
    "note" TEXT,
    "recorded_by_user_id" BIGINT,
    "voided_at" TIMESTAMP(3),
    "voided_by_user_id" BIGINT,
    "void_reason" TEXT,
    "client_action_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "modules_equipment_payment_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_organization_id_from_branch_id_s_idx" ON "modules_equipment_transfer"("organization_id", "from_branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_organization_id_to_branch_id_sta_idx" ON "modules_equipment_transfer"("organization_id", "to_branch_id", "status");

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_reference_idx" ON "modules_equipment_transfer" USING GIN ("reference" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_transfer_organization_id_reference_key" ON "modules_equipment_transfer"("organization_id", "reference");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_transfer_organization_id_client_ref_key" ON "modules_equipment_transfer"("organization_id", "client_ref");

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_line_transfer_id_idx" ON "modules_equipment_transfer_line"("transfer_id");

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_line_equipment_id_idx" ON "modules_equipment_transfer_line"("equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_transfer_line_destination_equipment_id_idx" ON "modules_equipment_transfer_line"("destination_equipment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_payment_assignment_id_idx" ON "modules_equipment_payment"("assignment_id");

-- CreateIndex
CREATE INDEX "modules_equipment_payment_organization_id_paid_at_idx" ON "modules_equipment_payment"("organization_id", "paid_at");

-- CreateIndex
CREATE INDEX "modules_equipment_payment_damage_id_idx" ON "modules_equipment_payment"("damage_id");

-- CreateIndex
CREATE UNIQUE INDEX "modules_equipment_payment_organization_id_client_action_id_key" ON "modules_equipment_payment"("organization_id", "client_action_id");

-- CreateIndex
CREATE INDEX "modules_equipment_assignment_organization_id_kind_payment_s_idx" ON "modules_equipment_assignment"("organization_id", "kind", "payment_status");

-- AddForeignKey
ALTER TABLE "modules_equipment_transfer_line" ADD CONSTRAINT "modules_equipment_transfer_line_transfer_id_fkey" FOREIGN KEY ("transfer_id") REFERENCES "modules_equipment_transfer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_transfer_line" ADD CONSTRAINT "modules_equipment_transfer_line_equipment_id_fkey" FOREIGN KEY ("equipment_id") REFERENCES "modules_equipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_transfer_line" ADD CONSTRAINT "modules_equipment_transfer_line_destination_equipment_id_fkey" FOREIGN KEY ("destination_equipment_id") REFERENCES "modules_equipment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "modules_equipment_payment" ADD CONSTRAINT "modules_equipment_payment_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "modules_equipment_assignment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Row invariants the schema language cannot express — hand-written (Prisma has no CHECK syntax), §4.4.
-- A transfer moves units between two DIFFERENT branches.
ALTER TABLE "modules_equipment_transfer" ADD CONSTRAINT "modules_equipment_transfer_branches_chk"
  CHECK (from_branch_id <> to_branch_id);

-- A transfer line never accounts for more units than it sent.
ALTER TABLE "modules_equipment_transfer_line" ADD CONSTRAINT "modules_equipment_transfer_line_qty_chk"
  CHECK (quantity > 0 AND qty_received >= 0 AND qty_damaged >= 0 AND qty_missing >= 0
         AND qty_received + qty_damaged + qty_missing <= quantity);

-- Checkout money is never negative, and a CHECKOUT always names who has the equipment and when it
-- is due back (BR19) — an ISSUE is unconstrained by both.
ALTER TABLE "modules_equipment_assignment" ADD CONSTRAINT "modules_equipment_assignment_money_chk"
  CHECK (deposit_amount >= 0 AND fee_amount >= 0);
ALTER TABLE "modules_equipment_assignment" ADD CONSTRAINT "modules_equipment_assignment_checkout_chk"
  CHECK (kind <> 'CHECKOUT' OR (expected_return_at IS NOT NULL
         AND (holder_user_id IS NOT NULL OR borrower_name IS NOT NULL OR borrower_customer_id IS NOT NULL)));

-- A payment is a positive amount whose direction matches its kind: money received (IN), a deposit
-- given back (OUT) or a deposit the store keeps (RETAIN).
ALTER TABLE "modules_equipment_payment" ADD CONSTRAINT "modules_equipment_payment_chk"
  CHECK (amount > 0 AND (
    (kind IN ('DEPOSIT', 'FEE', 'DAMAGE_CHARGE') AND direction = 'IN')
    OR (kind = 'DEPOSIT_REFUND' AND direction = 'OUT')
    OR (kind = 'DEPOSIT_FORFEIT' AND direction = 'RETAIN')));
