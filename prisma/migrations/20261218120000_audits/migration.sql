-- CreateEnum
CREATE TYPE "AuditCategory" AS ENUM ('LICENSE', 'PAYMENT', 'ENVIRONMENT', 'REPORTING');

-- CreateEnum
CREATE TYPE "AuditType" AS ENUM ('ANNUAL', 'RANDOM', 'FOLLOW_UP', 'COMPLAINT');

-- CreateEnum
CREATE TYPE "AuditStatus" AS ENUM ('OPEN', 'SUBMITTED');

-- CreateEnum
CREATE TYPE "AuditVerdict" AS ENUM ('OK', 'PARTIAL', 'NON');

-- CreateEnum
CREATE TYPE "AuditMark" AS ENUM ('PASS', 'PARTIAL', 'FAIL');

-- CreateEnum
CREATE TYPE "FindingSeverity" AS ENUM ('HIGH', 'MEDIUM');

-- CreateEnum
CREATE TYPE "FindingStatus" AS ENUM ('OPEN', 'RESOLVED');

-- CreateTable
CREATE TABLE "audit_criterion" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "category" "AuditCategory" NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "weight" INTEGER NOT NULL,
    "is_mandatory" BOOLEAN NOT NULL DEFAULT false,
    "pass_if" VARCHAR(500) NOT NULL,
    "partial_if" VARCHAR(500),
    "evidence_hint" VARCHAR(200),
    "sectors" "Sector"[] DEFAULT ARRAY[]::"Sector"[],
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_criterion_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_setting" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "ok_min" INTEGER NOT NULL DEFAULT 80,
    "partial_min" INTEGER NOT NULL DEFAULT 60,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_setting_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "project_id" BIGINT NOT NULL,
    "type" "AuditType" NOT NULL,
    "year" INTEGER NOT NULL,
    "visit_date" DATE NOT NULL,
    "due_date" DATE,
    "lead_id" BIGINT NOT NULL,
    "note" VARCHAR(1000),
    "notify_business" BOOLEAN NOT NULL DEFAULT true,
    "categories" "AuditCategory"[],
    "status" "AuditStatus" NOT NULL DEFAULT 'OPEN',
    "score" INTEGER,
    "verdict" "AuditVerdict",
    "submitted_at" TIMESTAMP(3),
    "submitted_by" BIGINT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_member" (
    "id" BIGSERIAL NOT NULL,
    "audit_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,

    CONSTRAINT "audit_member_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_item" (
    "id" BIGSERIAL NOT NULL,
    "audit_id" BIGINT NOT NULL,
    "criterion_id" BIGINT NOT NULL,
    "code" VARCHAR(10) NOT NULL,
    "category" "AuditCategory" NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "weight" INTEGER NOT NULL,
    "is_mandatory" BOOLEAN NOT NULL,
    "pass_if" VARCHAR(500) NOT NULL,
    "partial_if" VARCHAR(500),
    "evidence_hint" VARCHAR(200),
    "result" "AuditMark",
    "note" VARCHAR(1000),
    "updated_by" BIGINT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_item_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_evidence" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "audit_id" BIGINT NOT NULL,
    "item_id" BIGINT,
    "file_id" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_finding" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "audit_id" BIGINT NOT NULL,
    "item_id" BIGINT NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "severity" "FindingSeverity" NOT NULL,
    "title" VARCHAR(1000) NOT NULL,
    "action" VARCHAR(500) NOT NULL,
    "due_date" DATE NOT NULL,
    "owner" VARCHAR(160),
    "status" "FindingStatus" NOT NULL DEFAULT 'OPEN',
    "resolved_at" TIMESTAMP(3),
    "resolved_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_finding_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "audit_criterion_organization_id_code_key" ON "audit_criterion"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "audit_setting_organization_id_key" ON "audit_setting"("organization_id");

-- CreateIndex
CREATE INDEX "audit_organization_id_status_idx" ON "audit"("organization_id", "status");

-- CreateIndex
CREATE INDEX "audit_organization_id_year_idx" ON "audit"("organization_id", "year");

-- CreateIndex
CREATE INDEX "audit_project_id_year_idx" ON "audit"("project_id", "year");

-- CreateIndex
CREATE UNIQUE INDEX "audit_organization_id_code_key" ON "audit"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "audit_member_audit_id_user_id_key" ON "audit_member"("audit_id", "user_id");

-- CreateIndex
CREATE INDEX "audit_item_criterion_id_idx" ON "audit_item"("criterion_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_item_audit_id_criterion_id_key" ON "audit_item"("audit_id", "criterion_id");

-- CreateIndex
CREATE INDEX "audit_evidence_audit_id_idx" ON "audit_evidence"("audit_id");

-- CreateIndex
CREATE UNIQUE INDEX "audit_finding_item_id_key" ON "audit_finding"("item_id");

-- CreateIndex
CREATE INDEX "audit_finding_organization_id_status_due_date_idx" ON "audit_finding"("organization_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "audit_finding_audit_id_idx" ON "audit_finding"("audit_id");

-- AddForeignKey
ALTER TABLE "audit" ADD CONSTRAINT "audit_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_member" ADD CONSTRAINT "audit_member_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "audit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_item" ADD CONSTRAINT "audit_item_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "audit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_item" ADD CONSTRAINT "audit_item_criterion_id_fkey" FOREIGN KEY ("criterion_id") REFERENCES "audit_criterion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence" ADD CONSTRAINT "audit_evidence_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "audit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_evidence" ADD CONSTRAINT "audit_evidence_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "audit_item"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_finding" ADD CONSTRAINT "audit_finding_audit_id_fkey" FOREIGN KEY ("audit_id") REFERENCES "audit"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_finding" ADD CONSTRAINT "audit_finding_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "audit_item"("id") ON DELETE CASCADE ON UPDATE CASCADE;
