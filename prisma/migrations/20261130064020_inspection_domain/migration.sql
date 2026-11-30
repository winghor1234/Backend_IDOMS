-- CreateEnum
CREATE TYPE "Department" AS ENUM ('TRACKING', 'INSPECTION', 'FINANCE');

-- CreateEnum
CREATE TYPE "Sector" AS ENUM ('ENERGY', 'MINING', 'FACTORY', 'AGRICULTURE', 'OTHER');

-- CreateEnum
CREATE TYPE "ProjectStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'RETURNED', 'ACTIVE', 'SUSPENDED', 'CLOSED');

-- CreateEnum
CREATE TYPE "LicenseType" AS ENUM ('CA_MOU', 'ECC', 'EIA', 'IEE', 'OTHER');

-- CreateEnum
CREATE TYPE "Frequency" AS ENUM ('MONTHLY', 'QUARTERLY', 'YEARLY', 'ONE_TIME');

-- CreateEnum
CREATE TYPE "ObligationStatus" AS ENUM ('DRAFT', 'REVIEW', 'RETURNED', 'NOTIFIED', 'COLLECTING', 'ESCALATED', 'OBJECTION', 'VERIFYING', 'CLOSED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentChannel" AS ENUM ('BANK_TRANSFER', 'CASH', 'TAXRIS', 'OTHER');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING_VERIFY', 'NEED_EVIDENCE', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ObjectionType" AS ENUM ('OBJECTION', 'WAIVER', 'REDUCTION', 'EXTENSION');

-- CreateEnum
CREATE TYPE "RequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'RETURNED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalType" AS ENUM ('PROJECT_REGISTER', 'OBLIGATION_ISSUE', 'ESCALATION', 'OBJECTION', 'PAYMENT_VERIFY', 'CERTIFICATE');

-- CreateEnum
CREATE TYPE "StepRole" AS ENUM ('PROPOSER', 'REVIEWER', 'APPROVER');

-- CreateEnum
CREATE TYPE "CollectionActionType" AS ENUM ('PHONE_CALL', 'LETTER', 'SITE_VISIT', 'NOTICE', 'MEETING', 'OTHER');

-- CreateEnum
CREATE TYPE "ReminderChannel" AS ENUM ('EMAIL', 'SMS', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "CertificateStatus" AS ENUM ('DRAFT', 'PENDING_SIGN', 'ISSUED', 'REVOKED');

-- CreateTable
CREATE TABLE "company" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "tin" VARCHAR(32) NOT NULL,
    "enterprise_no" VARCHAR(64),
    "name" TEXT NOT NULL,
    "name_en" TEXT,
    "address" TEXT,
    "province" VARCHAR(80),
    "district" VARCHAR(80),
    "village" VARCHAR(80),
    "phone" VARCHAR(32),
    "email" TEXT,
    "note" TEXT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "company_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_contact" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "company_id" BIGINT NOT NULL,
    "full_name" TEXT NOT NULL,
    "position" TEXT,
    "phone" VARCHAR(32),
    "whatsapp" VARCHAR(32),
    "email" TEXT,
    "is_primary" BOOLEAN NOT NULL DEFAULT false,
    "receive_reminders" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "company_contact_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "company_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" TEXT NOT NULL,
    "sector" "Sector" NOT NULL,
    "capacity_value" DECIMAL(18,4),
    "capacity_unit" VARCHAR(20),
    "province" VARCHAR(80),
    "district" VARCHAR(80),
    "village" VARCHAR(80),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "start_date" DATE,
    "end_date" DATE,
    "status" "ProjectStatus" NOT NULL DEFAULT 'DRAFT',
    "description" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "project_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_license" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "project_id" BIGINT NOT NULL,
    "type" "LicenseType" NOT NULL,
    "number" VARCHAR(64) NOT NULL,
    "issued_by" TEXT,
    "issued_date" DATE,
    "expiry_date" DATE,
    "file_id" BIGINT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "project_license_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "project_document" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "project_id" BIGINT NOT NULL,
    "doc_type" VARCHAR(40) NOT NULL,
    "title" TEXT,
    "file_id" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "project_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obligation_type" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" TEXT NOT NULL,
    "frequency" "Frequency" NOT NULL,
    "default_due_day" INTEGER NOT NULL DEFAULT 15,
    "description" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obligation_type_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obligation_schedule" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "project_id" BIGINT NOT NULL,
    "obligation_type_id" BIGINT NOT NULL,
    "frequency" "Frequency" NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "calc_method" VARCHAR(40),
    "calc_params" JSONB,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "due_day" INTEGER,
    "last_generated_to" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "obligation_schedule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obligation" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "project_id" BIGINT NOT NULL,
    "obligation_type_id" BIGINT NOT NULL,
    "schedule_id" BIGINT,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "waived_total" BIGINT NOT NULL DEFAULT 0,
    "paid_total" BIGINT NOT NULL DEFAULT 0,
    "balance" BIGINT NOT NULL,
    "status" "ObligationStatus" NOT NULL DEFAULT 'DRAFT',
    "previous_status" "ObligationStatus",
    "version" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "approved_by" BIGINT,
    "approved_at" TIMESTAMP(3),
    "notified_at" TIMESTAMP(3),
    "overdue_at" TIMESTAMP(3),
    "closed_at" TIMESTAMP(3),
    "cancelled_reason" TEXT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "obligation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obligation_status_history" (
    "id" BIGSERIAL NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "from_status" "ObligationStatus",
    "to_status" "ObligationStatus" NOT NULL,
    "action" VARCHAR(40) NOT NULL,
    "note" TEXT,
    "actor_id" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obligation_status_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "obligation_reminder" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "offset_days" INTEGER NOT NULL,
    "channel" "ReminderChannel" NOT NULL,
    "recipient" TEXT NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "outbox_id" BIGINT,
    "error" TEXT,
    "sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "obligation_reminder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_action" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "type" "CollectionActionType" NOT NULL,
    "contacted_at" TIMESTAMP(3) NOT NULL,
    "contact_person" TEXT,
    "result" TEXT,
    "promise_pay_date" DATE,
    "next_follow_up" DATE,
    "file_id" BIGINT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "collection_action_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "objection" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "type" "ObjectionType" NOT NULL,
    "reason" TEXT NOT NULL,
    "requested_amount" BIGINT,
    "approved_amount" BIGINT,
    "new_due_date" DATE,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "decision_note" TEXT,
    "file_id" BIGINT,
    "decided_by" BIGINT,
    "decided_at" TIMESTAMP(3),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "objection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bank" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "bank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "company_id" BIGINT NOT NULL,
    "amount" BIGINT NOT NULL,
    "currency_code" VARCHAR(3) NOT NULL DEFAULT 'LAK',
    "unallocated_amount" BIGINT NOT NULL DEFAULT 0,
    "paid_date" DATE NOT NULL,
    "channel" "PaymentChannel" NOT NULL,
    "bank_id" BIGINT,
    "bank_reference" VARCHAR(64),
    "receipt_no" VARCHAR(64),
    "prepaid_months" INTEGER,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING_VERIFY',
    "evidence_file_id" BIGINT,
    "note" TEXT,
    "version" INTEGER NOT NULL DEFAULT 0,
    "verified_by" BIGINT,
    "verified_at" TIMESTAMP(3),
    "reject_reason" TEXT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_allocation" (
    "id" BIGSERIAL NOT NULL,
    "payment_id" BIGINT NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "amount" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_allocation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "certificate" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "project_id" BIGINT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" "CertificateStatus" NOT NULL DEFAULT 'DRAFT',
    "verify_token" VARCHAR(64) NOT NULL,
    "file_id" BIGINT,
    "signed_by" BIGINT,
    "signed_at" TIMESTAMP(3),
    "revoked_reason" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "certificate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_request" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "type" "ApprovalType" NOT NULL,
    "entity_type" VARCHAR(40) NOT NULL,
    "entity_id" BIGINT NOT NULL,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "current_step" INTEGER NOT NULL DEFAULT 1,
    "submitted_by" BIGINT,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_at" TIMESTAMP(3),

    CONSTRAINT "approval_request_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_step" (
    "id" BIGSERIAL NOT NULL,
    "request_id" BIGINT NOT NULL,
    "step_no" INTEGER NOT NULL,
    "role" "StepRole" NOT NULL,
    "department" "Department" NOT NULL,
    "decision" "RequestStatus",
    "actor_id" BIGINT,
    "comment" TEXT,
    "decided_at" TIMESTAMP(3),

    CONSTRAINT "approval_step_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_rule" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "type" "ApprovalType" NOT NULL,
    "step_no" INTEGER NOT NULL,
    "role" "StepRole" NOT NULL,
    "department" "Department" NOT NULL,

    CONSTRAINT "approval_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_sequence" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "doc_type" VARCHAR(10) NOT NULL,
    "period_key" VARCHAR(8) NOT NULL,
    "last_no" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "document_sequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "company_organization_id_deleted_at_idx" ON "company"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "company_name_tin_idx" ON "company" USING GIN ("name" gin_trgm_ops, "tin" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "company_organization_id_tin_key" ON "company"("organization_id", "tin");

-- CreateIndex
CREATE INDEX "company_contact_company_id_idx" ON "company_contact"("company_id");

-- CreateIndex
CREATE INDEX "project_organization_id_status_idx" ON "project"("organization_id", "status");

-- CreateIndex
CREATE INDEX "project_organization_id_sector_idx" ON "project"("organization_id", "sector");

-- CreateIndex
CREATE INDEX "project_company_id_idx" ON "project"("company_id");

-- CreateIndex
CREATE INDEX "project_organization_id_deleted_at_idx" ON "project"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "project_name_code_idx" ON "project" USING GIN ("name" gin_trgm_ops, "code" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "project_organization_id_code_key" ON "project"("organization_id", "code");

-- CreateIndex
CREATE INDEX "project_license_project_id_idx" ON "project_license"("project_id");

-- CreateIndex
CREATE INDEX "project_license_organization_id_expiry_date_idx" ON "project_license"("organization_id", "expiry_date");

-- CreateIndex
CREATE UNIQUE INDEX "project_license_organization_id_type_number_key" ON "project_license"("organization_id", "type", "number");

-- CreateIndex
CREATE INDEX "project_document_project_id_doc_type_idx" ON "project_document"("project_id", "doc_type");

-- CreateIndex
CREATE UNIQUE INDEX "obligation_type_organization_id_code_key" ON "obligation_type"("organization_id", "code");

-- CreateIndex
CREATE INDEX "obligation_schedule_organization_id_is_active_idx" ON "obligation_schedule"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "obligation_schedule_project_id_idx" ON "obligation_schedule"("project_id");

-- CreateIndex
CREATE INDEX "obligation_organization_id_status_due_date_idx" ON "obligation"("organization_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "obligation_project_id_status_idx" ON "obligation"("project_id", "status");

-- CreateIndex
CREATE INDEX "obligation_organization_id_deleted_at_idx" ON "obligation"("organization_id", "deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "obligation_organization_id_code_key" ON "obligation"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "obligation_schedule_id_period_start_key" ON "obligation"("schedule_id", "period_start");

-- CreateIndex
CREATE INDEX "obligation_status_history_obligation_id_created_at_idx" ON "obligation_status_history"("obligation_id", "created_at");

-- CreateIndex
CREATE INDEX "obligation_reminder_organization_id_status_idx" ON "obligation_reminder"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "obligation_reminder_obligation_id_offset_days_channel_recip_key" ON "obligation_reminder"("obligation_id", "offset_days", "channel", "recipient");

-- CreateIndex
CREATE INDEX "collection_action_obligation_id_contacted_at_idx" ON "collection_action"("obligation_id", "contacted_at");

-- CreateIndex
CREATE INDEX "collection_action_organization_id_next_follow_up_idx" ON "collection_action"("organization_id", "next_follow_up");

-- CreateIndex
CREATE INDEX "objection_obligation_id_idx" ON "objection"("obligation_id");

-- CreateIndex
CREATE INDEX "objection_organization_id_status_idx" ON "objection"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "bank_organization_id_code_key" ON "bank"("organization_id", "code");

-- CreateIndex
CREATE INDEX "payment_organization_id_status_idx" ON "payment"("organization_id", "status");

-- CreateIndex
CREATE INDEX "payment_company_id_paid_date_idx" ON "payment"("company_id", "paid_date");

-- CreateIndex
CREATE UNIQUE INDEX "payment_organization_id_code_key" ON "payment"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "payment_organization_id_receipt_no_key" ON "payment"("organization_id", "receipt_no");

-- CreateIndex
CREATE INDEX "payment_allocation_obligation_id_idx" ON "payment_allocation"("obligation_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_allocation_payment_id_obligation_id_key" ON "payment_allocation"("payment_id", "obligation_id");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_verify_token_key" ON "certificate"("verify_token");

-- CreateIndex
CREATE INDEX "certificate_project_id_idx" ON "certificate"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX "certificate_organization_id_code_key" ON "certificate"("organization_id", "code");

-- CreateIndex
CREATE INDEX "approval_request_organization_id_status_type_idx" ON "approval_request"("organization_id", "status", "type");

-- CreateIndex
CREATE INDEX "approval_request_entity_type_entity_id_idx" ON "approval_request"("entity_type", "entity_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_step_request_id_step_no_key" ON "approval_step"("request_id", "step_no");

-- CreateIndex
CREATE UNIQUE INDEX "approval_rule_organization_id_type_step_no_key" ON "approval_rule"("organization_id", "type", "step_no");

-- CreateIndex
CREATE UNIQUE INDEX "document_sequence_organization_id_doc_type_period_key_key" ON "document_sequence"("organization_id", "doc_type", "period_key");

-- AddForeignKey
ALTER TABLE "company_contact" ADD CONSTRAINT "company_contact_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_license" ADD CONSTRAINT "project_license_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project_document" ADD CONSTRAINT "project_document_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation_schedule" ADD CONSTRAINT "obligation_schedule_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation_schedule" ADD CONSTRAINT "obligation_schedule_obligation_type_id_fkey" FOREIGN KEY ("obligation_type_id") REFERENCES "obligation_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_obligation_type_id_fkey" FOREIGN KEY ("obligation_type_id") REFERENCES "obligation_type"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation" ADD CONSTRAINT "obligation_schedule_id_fkey" FOREIGN KEY ("schedule_id") REFERENCES "obligation_schedule"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation_status_history" ADD CONSTRAINT "obligation_status_history_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation_reminder" ADD CONSTRAINT "obligation_reminder_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_action" ADD CONSTRAINT "collection_action_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "objection" ADD CONSTRAINT "objection_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_company_id_fkey" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment" ADD CONSTRAINT "payment_bank_id_fkey" FOREIGN KEY ("bank_id") REFERENCES "bank"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_allocation" ADD CONSTRAINT "payment_allocation_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_step" ADD CONSTRAINT "approval_step_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;
