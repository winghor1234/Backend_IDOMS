-- DropForeignKey
ALTER TABLE "policy" DROP CONSTRAINT "policy_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "policy" DROP CONSTRAINT "policy_role_id_fkey";

-- DropTable
DROP TABLE "policy";

-- DropEnum
DROP TYPE "PolicyEffect";
