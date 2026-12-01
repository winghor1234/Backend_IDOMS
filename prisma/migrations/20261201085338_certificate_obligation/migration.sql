-- AlterTable
ALTER TABLE "certificate" ADD COLUMN     "amount" BIGINT NOT NULL DEFAULT 0,
ADD COLUMN     "obligation_id" BIGINT,
ADD COLUMN     "receipt_no" VARCHAR(200);

-- CreateIndex
CREATE INDEX "certificate_obligation_id_idx" ON "certificate"("obligation_id");

-- CreateIndex
CREATE INDEX "certificate_organization_id_status_idx" ON "certificate"("organization_id", "status");

-- AddForeignKey
ALTER TABLE "certificate" ADD CONSTRAINT "certificate_obligation_id_fkey" FOREIGN KEY ("obligation_id") REFERENCES "obligation"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
