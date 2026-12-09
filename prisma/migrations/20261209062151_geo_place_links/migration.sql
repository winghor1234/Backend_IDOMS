-- AlterTable
ALTER TABLE "company" ADD COLUMN     "district_id" BIGINT,
ADD COLUMN     "province_id" BIGINT,
ADD COLUMN     "village_id" BIGINT;

-- AlterTable
ALTER TABLE "project" ADD COLUMN     "district_id" BIGINT,
ADD COLUMN     "province_id" BIGINT,
ADD COLUMN     "village_id" BIGINT;

-- CreateIndex
CREATE INDEX "company_province_id_idx" ON "company"("province_id");

-- CreateIndex
CREATE INDEX "company_district_id_idx" ON "company"("district_id");

-- CreateIndex
CREATE INDEX "company_village_id_idx" ON "company"("village_id");

-- CreateIndex
CREATE INDEX "project_province_id_idx" ON "project"("province_id");

-- CreateIndex
CREATE INDEX "project_district_id_idx" ON "project"("district_id");

-- CreateIndex
CREATE INDEX "project_village_id_idx" ON "project"("village_id");

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_province_id_fkey" FOREIGN KEY ("province_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_province_id_fkey" FOREIGN KEY ("province_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "project" ADD CONSTRAINT "project_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Link existing rows to ພູມສາດ by their place text (province → district → village).
-- Rows whose text does not match an area keep NULL ids and their text.
UPDATE "project" t SET "province_id" = g."id"
  FROM "geo_area" g
  WHERE g."organization_id" = t."organization_id" AND g."level" = 'PROVINCE' AND g."name_lo" = t."province";
UPDATE "project" t SET "district_id" = g."id"
  FROM "geo_area" g
  WHERE g."parent_id" = t."province_id" AND g."level" = 'DISTRICT' AND g."name_lo" = t."district";
UPDATE "project" t SET "village_id" = g."id"
  FROM "geo_area" g
  WHERE g."parent_id" = t."district_id" AND g."level" = 'VILLAGE' AND g."name_lo" = t."village";
UPDATE "company" t SET "province_id" = g."id"
  FROM "geo_area" g
  WHERE g."organization_id" = t."organization_id" AND g."level" = 'PROVINCE' AND g."name_lo" = t."province";
UPDATE "company" t SET "district_id" = g."id"
  FROM "geo_area" g
  WHERE g."parent_id" = t."province_id" AND g."level" = 'DISTRICT' AND g."name_lo" = t."district";
UPDATE "company" t SET "village_id" = g."id"
  FROM "geo_area" g
  WHERE g."parent_id" = t."district_id" AND g."level" = 'VILLAGE' AND g."name_lo" = t."village";
