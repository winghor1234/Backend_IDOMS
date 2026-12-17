-- CreateEnum
CREATE TYPE "ImportResult" AS ENUM ('DONE', 'PARTIAL', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ImportRowOutcome" AS ENUM ('CREATED', 'UPDATED', 'SKIPPED', 'FAILED');

-- AlterEnum
ALTER TYPE "ImportStatus" ADD VALUE 'IMPORTING';

-- AlterTable
ALTER TABLE "import_job" ADD COLUMN     "cancelled_at" TIMESTAMP(3),
ADD COLUMN     "created_rows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "failed_rows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "file_name" VARCHAR(255) NOT NULL,
ADD COLUMN     "file_size" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "headers" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "processed_rows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "result" "ImportResult",
ADD COLUMN     "sheet_name" VARCHAR(100),
ADD COLUMN     "skipped_rows" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "updated_rows" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "import_row" ADD COLUMN     "cells" JSONB NOT NULL,
ADD COLUMN     "commit_error" VARCHAR(500),
ADD COLUMN     "fixes" JSONB,
ADD COLUMN     "ignored" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "match" JSONB,
ADD COLUMN     "outcome" "ImportRowOutcome";

-- CreateIndex
CREATE INDEX "import_job_organization_id_type_created_at_idx" ON "import_job"("organization_id", "type", "created_at");

-- CreateIndex
CREATE INDEX "import_job_status_idx" ON "import_job"("status");
