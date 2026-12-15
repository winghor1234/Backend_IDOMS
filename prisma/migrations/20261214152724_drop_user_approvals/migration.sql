-- Neither new accounts nor role changes need approval any more (user decision 2026-12-14): the
-- admin's change applies at once. Waiting role changes are dropped, not applied; their approvals
-- go too (before the workflow they ran on, which they restrict). Role grants of the code cascade.
DELETE FROM "approval_request" WHERE "type" = 'USER_ROLE';
DELETE FROM "approval_rule" WHERE "type" = 'USER_ROLE';
DELETE FROM "approval_workflow" WHERE "type" = 'USER_ROLE';
DELETE FROM "permission" WHERE "code" = 'platform.users.approve';

-- AlterEnum
BEGIN;
CREATE TYPE "ApprovalType_new" AS ENUM ('PROJECT_REGISTER', 'OBLIGATION_ISSUE', 'ESCALATION', 'OBJECTION', 'PAYMENT_VERIFY', 'CERTIFICATE');
ALTER TABLE "approval_request" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TABLE "approval_workflow" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TABLE "approval_rule" ALTER COLUMN "type" TYPE "ApprovalType_new" USING ("type"::text::"ApprovalType_new");
ALTER TYPE "ApprovalType" RENAME TO "ApprovalType_old";
ALTER TYPE "ApprovalType_new" RENAME TO "ApprovalType";
DROP TYPE "public"."ApprovalType_old";
COMMIT;

-- DropForeignKey
ALTER TABLE "user_access_request" DROP CONSTRAINT "user_access_request_from_role_id_fkey";

-- DropForeignKey
ALTER TABLE "user_access_request" DROP CONSTRAINT "user_access_request_member_id_fkey";

-- DropForeignKey
ALTER TABLE "user_access_request" DROP CONSTRAINT "user_access_request_role_id_fkey";

-- DropTable
DROP TABLE "user_access_request";
