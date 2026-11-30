-- AlterTable
ALTER TABLE "supplier" ADD COLUMN     "barcode" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "supplier_organization_id_barcode_key" ON "supplier"("organization_id", "barcode");
