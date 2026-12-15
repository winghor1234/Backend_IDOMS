-- New accounts no longer need approval (user decision 2026-12-14): an account waiting for one
-- opens now, and its request + approval go (approval requests before the workflow they ran on,
-- which they restrict).
UPDATE "organization_member" SET "status" = 'ACTIVE' WHERE "status" = 'AWAITING_APPROVAL';
DELETE FROM "user_access_request" WHERE "kind" = 'NEW_ACCOUNT';
DELETE FROM "approval_request" WHERE "type" = 'USER_ACCOUNT';
DELETE FROM "approval_rule" WHERE "type" = 'USER_ACCOUNT';
DELETE FROM "approval_workflow" WHERE "type" = 'USER_ACCOUNT';

-- AlterEnum
BEGIN;
CREATE TYPE "ApprovalType_new" AS ENUM ('PROJECT_REGISTER', 'OBLIGATION_ISSUE', 'ESCALATION', 'OBJECTION', 'PAYMENT_VERIFY', 'CERTIFICATE', 'USER_ROLE');
ALTER TABLE "approval_request" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TABLE "approval_workflow" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TABLE "approval_rule" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TYPE "ApprovalType" RENAME TO "ApprovalType_old";
ALTER TYPE "ApprovalType_new" RENAME TO "ApprovalType";
DROP TYPE "public"."ApprovalType_old";
COMMIT;

-- AlterEnum
BEGIN;
CREATE TYPE "MemberStatus_new" AS ENUM ('ACTIVE', 'INACTIVE', 'SUSPENDED');
ALTER TABLE "public"."organization_member" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "organization_member" ALTER COLUMN "status" TYPE "MemberStatus_new" USING ("status"::text::"MemberStatus_new");
ALTER TYPE "MemberStatus" RENAME TO "MemberStatus_old";
ALTER TYPE "MemberStatus_new" RENAME TO "MemberStatus";
DROP TYPE "public"."MemberStatus_old";
ALTER TABLE "organization_member" ALTER COLUMN "status" SET DEFAULT 'ACTIVE';
COMMIT;

-- AlterTable
ALTER TABLE "user_access_request" DROP COLUMN "kind";

-- DropEnum
DROP TYPE "AccessRequestKind";
