-- DropForeignKey
ALTER TABLE "modules_department" DROP CONSTRAINT "modules_department_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "organization_language" DROP CONSTRAINT "organization_language_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "organization_member" DROP CONSTRAINT "organization_member_department_id_fkey";

-- DropIndex
DROP INDEX "organization_member_department_id_idx";

-- AlterTable
ALTER TABLE "organization_member" DROP COLUMN "department_id";

-- DropTable
DROP TABLE "customer";

-- DropTable
DROP TABLE "entity_translation";

-- DropTable
DROP TABLE "modules_department";

-- DropTable
DROP TABLE "org_currency";

-- DropTable
DROP TABLE "organization_language";

-- DropTable
DROP TABLE "usage_api_endpoint_daily";

-- DropTable
DROP TABLE "usage_daily_rollup";

-- DropTable
DROP TABLE "usage_event";

-- DropEnum
DROP TYPE "UsageMetricType";
