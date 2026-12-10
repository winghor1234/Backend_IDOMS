-- AlterTable
ALTER TABLE "project" ADD COLUMN     "suspended_at" TIMESTAMP(3),
ADD COLUMN     "suspended_by" BIGINT,
ADD COLUMN     "suspended_reason" TEXT;
