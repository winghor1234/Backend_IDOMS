-- CreateEnum
CREATE TYPE "AccessRequestKind" AS ENUM ('NEW_ACCOUNT', 'ROLE_CHANGE');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "ApprovalType" ADD VALUE 'USER_ACCOUNT';
ALTER TYPE "ApprovalType" ADD VALUE 'USER_ROLE';

-- AlterEnum
ALTER TYPE "MemberStatus" ADD VALUE 'AWAITING_APPROVAL';

-- CreateTable
CREATE TABLE "user_access_request" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "member_id" BIGINT NOT NULL,
    "kind" "AccessRequestKind" NOT NULL,
    "role_id" BIGINT,
    "from_role_id" BIGINT,
    "status" "RequestStatus" NOT NULL DEFAULT 'PENDING',
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_at" TIMESTAMP(3),

    CONSTRAINT "user_access_request_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "user_access_request_organization_id_status_idx" ON "user_access_request"("organization_id", "status");

-- CreateIndex
CREATE INDEX "user_access_request_member_id_status_idx" ON "user_access_request"("member_id", "status");

-- CreateIndex
CREATE INDEX "user_access_request_role_id_idx" ON "user_access_request"("role_id");

-- CreateIndex
CREATE INDEX "user_access_request_from_role_id_idx" ON "user_access_request"("from_role_id");

-- AddForeignKey
ALTER TABLE "user_access_request" ADD CONSTRAINT "user_access_request_member_id_fkey" FOREIGN KEY ("member_id") REFERENCES "organization_member"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_access_request" ADD CONSTRAINT "user_access_request_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_access_request" ADD CONSTRAINT "user_access_request_from_role_id_fkey" FOREIGN KEY ("from_role_id") REFERENCES "role"("id") ON DELETE SET NULL ON UPDATE CASCADE;
