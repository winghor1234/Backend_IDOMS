-- CreateEnum
CREATE TYPE "ReportKind" AS ENUM ('BUSINESS', 'OBLIGATION', 'PAYMENT', 'COMPLIANCE', 'AUDIT', 'OVERDUE', 'NOTIFICATION');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('XLSX', 'PDF');

-- CreateEnum
CREATE TYPE "ReportExportStatus" AS ENUM ('READY', 'FAILED');

-- CreateTable
CREATE TABLE "report_export" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "kind" "ReportKind" NOT NULL,
    "format" "ReportFormat" NOT NULL,
    "file_name" VARCHAR(160) NOT NULL,
    "filters" JSONB NOT NULL,
    "filter_label" VARCHAR(300) NOT NULL,
    "rows" INTEGER NOT NULL DEFAULT 0,
    "content" BYTEA,
    "status" "ReportExportStatus" NOT NULL DEFAULT 'READY',
    "error" VARCHAR(500),
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_export_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_export_organization_id_created_at_idx" ON "report_export"("organization_id", "created_at");
