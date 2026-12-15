-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ObjectionType" ADD VALUE 'INSTALLMENT';
ALTER TYPE "ObjectionType" ADD VALUE 'DEFERRAL';

-- AlterEnum
ALTER TYPE "RequestStatus" ADD VALUE 'DRAFT';

-- DropForeignKey
ALTER TABLE "reminder_rule" DROP CONSTRAINT "reminder_rule_template_id_fkey";

-- AlterTable
ALTER TABLE "objection" ADD COLUMN     "approval_id" BIGINT,
ADD COLUMN     "code" VARCHAR(32),
ADD COLUMN     "installments" INTEGER,
ADD COLUMN     "submitted_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "obligation_document" ADD COLUMN     "objection_id" BIGINT;

-- AlterTable
ALTER TABLE "reminder_rule" DROP COLUMN "template_id",
ADD COLUMN     "template_code" VARCHAR(40) NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "objection_organization_id_code_key" ON "objection"("organization_id", "code");

-- CreateIndex
CREATE INDEX "obligation_document_objection_id_idx" ON "obligation_document"("objection_id");

-- AddForeignKey
ALTER TABLE "obligation_document" ADD CONSTRAINT "obligation_document_objection_id_fkey" FOREIGN KEY ("objection_id") REFERENCES "objection"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Requests filed before drafts existed were sent when they were created.
UPDATE "objection" SET "submitted_at" = "created_at" WHERE "submitted_at" IS NULL;
