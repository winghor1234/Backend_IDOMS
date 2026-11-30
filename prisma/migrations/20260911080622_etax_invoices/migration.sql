-- e-Tax: Lao electronic invoices (gateway integration).
--
-- Additive: two nullable columns on `sale_order` (who the invoice is made out to), an
-- org-level access switch owned by platform staff, the invoice ledger itself, its attempt
-- log, and the platform's gateway-credential singleton. Nothing here changes an existing
-- row, and the feature stays inert until ETAX_GATEWAY_MODE is set and an org is enabled.
--
-- Statuses are TEXT, not enums, for the reason the rest of the modules schema gives:
-- the state set is a product decision validated at the service edge
-- (`src/modules/pos/modules/etax/etax.states.ts`), and adding a state must not need a
-- migration plus a deploy-ordering dance.
--
-- Two indexes are hand-written below because Prisma cannot express them:
--   • `etax_invoice_one_live_per_order` — the DB-level idempotency for "one live invoice per
--     paid order". All three paid-writers converge on one seam, but the constraint is what
--     makes a concurrent replay + settle race harmless instead of a double filing.
--   • `etax_invoice_due_idx` — the sweeper's work queue, partial on `next_action_at IS NOT
--     NULL` so settled rows (the vast majority) never enter it.
--
-- AlterTable
ALTER TABLE "sale_order" ADD COLUMN     "etax_buyer_name" VARCHAR(300),
ADD COLUMN     "etax_buyer_tin" VARCHAR(22);

-- CreateTable
CREATE TABLE "etax_org_access" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "platform_enabled" BOOLEAN NOT NULL DEFAULT false,
    "environment" VARCHAR(8) NOT NULL DEFAULT 'dev',
    "note" TEXT,
    "updated_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "etax_org_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "etax_invoice" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "branch_id" BIGINT,
    "sale_order_id" BIGINT NOT NULL,
    "refund_order_id" BIGINT,
    "kind" VARCHAR(8) NOT NULL,
    "original_invoice_id" BIGINT,
    "supersedes_id" BIGINT,
    "generation" INTEGER NOT NULL DEFAULT 1,
    "serial_num" VARCHAR(32) NOT NULL,
    "environment" VARCHAR(8) NOT NULL,
    "status" VARCHAR(24) NOT NULL,
    "outcome_unknown" BOOLEAN NOT NULL DEFAULT false,
    "verify_status" VARCHAR(2),
    "verify_reason" TEXT,
    "next_action" VARCHAR(24),
    "next_action_at" TIMESTAMP(3),
    "locked_until" TIMESTAMP(3),
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "verify_count" INTEGER NOT NULL DEFAULT 0,
    "issue_code" VARCHAR(22) NOT NULL,
    "seller_snapshot" JSONB NOT NULL,
    "buyer_tin" VARCHAR(22),
    "buyer_name" VARCHAR(300),
    "business_time" TIMESTAMP(3) NOT NULL,
    "business_time_shifted" BOOLEAN NOT NULL DEFAULT false,
    "currency_code" VARCHAR(3) NOT NULL,
    "vat_rate_bps" INTEGER NOT NULL,
    "prices_include_vat" BOOLEAN NOT NULL,
    "total_net_minor" INTEGER NOT NULL,
    "total_tax_minor" INTEGER NOT NULL,
    "total_gross_minor" INTEGER NOT NULL,
    "vat_delta_minor" INTEGER NOT NULL DEFAULT 0,
    "invoice_number" VARCHAR(30),
    "issue_time" VARCHAR(32),
    "issued_at" TIMESTAMP(3),
    "check_code" VARCHAR(16),
    "qr_url" VARCHAR(300),
    "request_payload" JSONB,
    "response_payload" JSONB,
    "last_error_code" VARCHAR(32),
    "last_error_message" TEXT,
    "last_request_id" VARCHAR(64),
    "cancelled_at" TIMESTAMP(3),
    "created_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "etax_invoice_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "etax_attempt" (
    "id" BIGSERIAL NOT NULL,
    "etax_invoice_id" BIGINT NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "action" VARCHAR(24) NOT NULL,
    "trigger" VARCHAR(8) NOT NULL,
    "http_status" INTEGER,
    "success" BOOLEAN NOT NULL,
    "error_code" VARCHAR(32),
    "error_message" TEXT,
    "request_id" VARCHAR(64),
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "etax_attempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_etax_config" (
    "id" BIGSERIAL NOT NULL,
    "singleton" BOOLEAN NOT NULL DEFAULT true,
    "gateway_host" VARCHAR(255),
    "dev_username" VARCHAR(120),
    "dev_secret_sealed" TEXT,
    "prod_username" VARCHAR(120),
    "prod_secret_sealed" TEXT,
    "http_timeout_ms" INTEGER,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "updated_by_user_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_etax_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "etax_org_access_organization_id_key" ON "etax_org_access"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "etax_invoice_serial_num_key" ON "etax_invoice"("serial_num");

-- CreateIndex
CREATE INDEX "etax_invoice_organization_id_created_at_idx" ON "etax_invoice"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "etax_invoice_organization_id_branch_id_status_created_at_idx" ON "etax_invoice"("organization_id", "branch_id", "status", "created_at");

-- CreateIndex
CREATE INDEX "etax_invoice_sale_order_id_idx" ON "etax_invoice"("sale_order_id");

-- CreateIndex
CREATE INDEX "etax_invoice_invoice_number_idx" ON "etax_invoice"("invoice_number");

-- CreateIndex
-- Partial: the sweeper's work queue. Prisma declares the plain form; the WHERE is ours.
CREATE INDEX "etax_invoice_next_action_at_idx" ON "etax_invoice"("next_action_at") WHERE "next_action_at" IS NOT NULL;

-- One LIVE invoice per order. Cancelled/invalid/failed rows drop out so a re-issue can append.
CREATE UNIQUE INDEX "etax_invoice_one_live_per_order" ON "etax_invoice"("sale_order_id")
  WHERE "kind" = 'INVOICE' AND "status" NOT IN ('CANCELLED', 'INVALID', 'FAILED', 'EXHAUSTED');

-- CreateIndex
CREATE INDEX "etax_attempt_etax_invoice_id_created_at_idx" ON "etax_attempt"("etax_invoice_id", "created_at");

-- CreateIndex
CREATE INDEX "etax_attempt_organization_id_created_at_idx" ON "etax_attempt"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "platform_etax_config_singleton_key" ON "platform_etax_config"("singleton");

-- AddForeignKey
ALTER TABLE "etax_attempt" ADD CONSTRAINT "etax_attempt_etax_invoice_id_fkey" FOREIGN KEY ("etax_invoice_id") REFERENCES "etax_invoice"("id") ON DELETE CASCADE ON UPDATE CASCADE;
