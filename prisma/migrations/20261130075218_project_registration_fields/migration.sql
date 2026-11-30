-- AlterEnum
ALTER TYPE "LicenseType" ADD VALUE 'BUSINESS_LICENSE';

-- AlterTable
ALTER TABLE "project" ADD COLUMN     "address" TEXT,
ADD COLUMN     "special_conditions" TEXT;
