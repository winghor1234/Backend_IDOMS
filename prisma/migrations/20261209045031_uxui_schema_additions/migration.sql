-- CreateEnum
CREATE TYPE "MessageChannel" AS ENUM ('SMS', 'EMAIL');

-- CreateEnum
CREATE TYPE "ReminderEvent" AS ENUM ('PAYMENT_DUE', 'LICENSE_EXPIRY');

-- CreateEnum
CREATE TYPE "ImportType" AS ENUM ('COMPANY', 'PAYMENT', 'REPORT_ROUND');

-- CreateEnum
CREATE TYPE "ImportStatus" AS ENUM ('UPLOADED', 'MAPPED', 'VALIDATED', 'IMPORTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportRowAction" AS ENUM ('CREATE', 'UPDATE', 'SKIP');

-- CreateEnum
CREATE TYPE "GeoLevel" AS ENUM ('PROVINCE', 'DISTRICT', 'VILLAGE');

-- AlterTable
ALTER TABLE "approval_rule" ADD COLUMN     "sla_days" INTEGER;

-- AlterTable
ALTER TABLE "approval_step" ADD COLUMN     "due_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "obligation_reminder" ADD COLUMN     "attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "template_id" BIGINT;

-- CreateTable
CREATE TABLE "obligation_document" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "obligation_id" BIGINT NOT NULL,
    "kind" VARCHAR(40) NOT NULL,
    "title" TEXT,
    "file_id" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "obligation_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_comment" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "request_id" BIGINT NOT NULL,
    "author_id" BIGINT,
    "body" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_comment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "message_template" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(40) NOT NULL,
    "name" TEXT NOT NULL,
    "channel" "MessageChannel" NOT NULL,
    "subject" TEXT,
    "body" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "message_template_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reminder_rule" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "event" "ReminderEvent" NOT NULL,
    "offset_days" INTEGER NOT NULL,
    "channels" "MessageChannel"[],
    "template_id" BIGINT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "reminder_rule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_job" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "type" "ImportType" NOT NULL,
    "file_id" BIGINT NOT NULL,
    "header_row" BOOLEAN NOT NULL DEFAULT true,
    "mapping" JSONB,
    "status" "ImportStatus" NOT NULL DEFAULT 'UPLOADED',
    "total_rows" INTEGER NOT NULL DEFAULT 0,
    "valid_rows" INTEGER NOT NULL DEFAULT 0,
    "invalid_rows" INTEGER NOT NULL DEFAULT 0,
    "duplicate_rows" INTEGER NOT NULL DEFAULT 0,
    "imported_rows" INTEGER NOT NULL DEFAULT 0,
    "imported_at" TIMESTAMP(3),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "import_job_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "import_row" (
    "id" BIGSERIAL NOT NULL,
    "job_id" BIGINT NOT NULL,
    "row_no" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "errors" JSONB,
    "duplicate_of" BIGINT,
    "action" "ImportRowAction" NOT NULL DEFAULT 'CREATE',
    "created_id" BIGINT,

    CONSTRAINT "import_row_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "geo_area" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "level" "GeoLevel" NOT NULL,
    "parent_id" BIGINT,
    "code" VARCHAR(20) NOT NULL,
    "name_lo" TEXT NOT NULL,
    "name_en" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "geo_area_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "obligation_document_obligation_id_kind_idx" ON "obligation_document"("obligation_id", "kind");

-- CreateIndex
CREATE INDEX "approval_comment_request_id_created_at_idx" ON "approval_comment"("request_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "message_template_organization_id_code_channel_key" ON "message_template"("organization_id", "code", "channel");

-- CreateIndex
CREATE UNIQUE INDEX "reminder_rule_organization_id_event_offset_days_key" ON "reminder_rule"("organization_id", "event", "offset_days");

-- CreateIndex
CREATE INDEX "import_job_organization_id_created_at_idx" ON "import_job"("organization_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "import_job_organization_id_code_key" ON "import_job"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "import_row_job_id_row_no_key" ON "import_row"("job_id", "row_no");

-- CreateIndex
CREATE INDEX "geo_area_organization_id_level_is_active_idx" ON "geo_area"("organization_id", "level", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "geo_area_organization_id_code_key" ON "geo_area"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "geo_area_organization_id_parent_id_name_lo_key" ON "geo_area"("organization_id", "parent_id", "name_lo");

-- CreateIndex
CREATE INDEX "payment_organization_id_bank_id_bank_reference_idx" ON "payment"("organization_id", "bank_id", "bank_reference");

-- AddForeignKey
ALTER TABLE "obligation_reminder" ADD CONSTRAINT "obligation_reminder_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "obligation_document" ADD CONSTRAINT "obligation_document_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_comment" ADD CONSTRAINT "approval_comment_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_request"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reminder_rule" ADD CONSTRAINT "reminder_rule_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "message_template"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_row" ADD CONSTRAINT "import_row_job_id_fkey" FOREIGN KEY ("job_id") REFERENCES "import_job"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "geo_area" ADD CONSTRAINT "geo_area_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
