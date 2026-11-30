-- DropForeignKey
ALTER TABLE "branch" DROP CONSTRAINT "branch_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "member_branch_access" DROP CONSTRAINT "member_branch_access_branch_id_fkey";

-- DropForeignKey
ALTER TABLE "member_branch_access" DROP CONSTRAINT "member_branch_access_member_id_fkey";

-- DropForeignKey
ALTER TABLE "organization_member" DROP CONSTRAINT "organization_member_default_branch_id_fkey";

-- DropIndex
DROP INDEX "organization_member_default_branch_id_idx";

-- AlterTable
ALTER TABLE "organization_member" DROP COLUMN "default_branch_id";

-- AlterTable
ALTER TABLE "user" ADD COLUMN     "preferences" JSONB;

-- Data: keep each user's personal preferences (language, date format …). They lived in the
-- `setting` table as key `me.preferences:<user id>`; copy them onto the new column before the
-- table is dropped below.
UPDATE "user" u
SET "preferences" = s."value"
FROM "setting" s
WHERE s."key" = 'me.preferences:' || u."id"::text
  AND s."deleted_at" IS NULL
  AND s."value" IS NOT NULL;

-- DropTable
DROP TABLE "branch";

-- DropTable
DROP TABLE "member_branch_access";

-- DropTable
DROP TABLE "setting";
