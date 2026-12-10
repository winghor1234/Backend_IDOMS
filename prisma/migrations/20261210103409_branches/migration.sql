-- CreateEnum
CREATE TYPE "BranchType" AS ENUM ('HEAD_OFFICE', 'PROVINCIAL', 'SERVICE_UNIT');

-- AlterTable
ALTER TABLE "company" ADD COLUMN     "branch_id" BIGINT;

-- AlterTable
ALTER TABLE "organization_member" ADD COLUMN     "branch_id" BIGINT;

-- CreateTable
CREATE TABLE "branch" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "BranchType" NOT NULL DEFAULT 'PROVINCIAL',
    "area" VARCHAR(200),
    "phone" VARCHAR(32),
    "email" VARCHAR(120),
    "address" VARCHAR(255),
    "province_id" BIGINT,
    "district_id" BIGINT,
    "village_id" BIGINT,
    "province" VARCHAR(80),
    "district" VARCHAR(80),
    "village" VARCHAR(80),
    "latitude" DECIMAL(9,6),
    "longitude" DECIMAL(9,6),
    "is_main" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "accepts_intake" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_manager" (
    "branch_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_manager_pkey" PRIMARY KEY ("branch_id","user_id")
);

-- CreateIndex
CREATE INDEX "branch_organization_id_is_active_idx" ON "branch"("organization_id", "is_active");

-- CreateIndex
CREATE INDEX "branch_province_id_idx" ON "branch"("province_id");

-- CreateIndex
CREATE INDEX "branch_district_id_idx" ON "branch"("district_id");

-- CreateIndex
CREATE INDEX "branch_village_id_idx" ON "branch"("village_id");

-- CreateIndex
CREATE UNIQUE INDEX "branch_organization_id_code_key" ON "branch"("organization_id", "code");

-- CreateIndex
CREATE INDEX "branch_manager_user_id_idx" ON "branch_manager"("user_id");

-- CreateIndex
CREATE INDEX "company_branch_id_idx" ON "company"("branch_id");

-- CreateIndex
CREATE INDEX "organization_member_branch_id_idx" ON "organization_member"("branch_id");

-- AddForeignKey
ALTER TABLE "organization_member" ADD CONSTRAINT "organization_member_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company" ADD CONSTRAINT "company_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_province_id_fkey" FOREIGN KEY ("province_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_district_id_fkey" FOREIGN KEY ("district_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch" ADD CONSTRAINT "branch_village_id_fkey" FOREIGN KEY ("village_id") REFERENCES "geo_area"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_manager" ADD CONSTRAINT "branch_manager_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branch"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_manager" ADD CONSTRAINT "branch_manager_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
