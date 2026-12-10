-- CreateEnum
CREATE TYPE "WorkflowStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateEnum
CREATE TYPE "StageKind" AS ENUM ('REVIEW', 'APPROVE', 'ACKNOWLEDGE');

-- AlterTable
ALTER TABLE "approval_request" ADD COLUMN     "workflow_id" BIGINT;

-- AlterTable
ALTER TABLE "approval_step" ADD COLUMN     "kind" "StageKind",
ADD COLUMN     "name" VARCHAR(120),
ADD COLUMN     "stage_id" BIGINT,
ALTER COLUMN "department" DROP NOT NULL;

-- CreateTable
CREATE TABLE "approval_workflow" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "type" "ApprovalType" NOT NULL,
    "version" INTEGER NOT NULL,
    "status" "WorkflowStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "published_by" BIGINT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "approval_workflow_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_workflow_stage" (
    "id" BIGSERIAL NOT NULL,
    "workflow_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "StageKind" NOT NULL,
    "role_id" BIGINT,
    "sla_days" INTEGER NOT NULL,
    "allow_return" BOOLEAN NOT NULL DEFAULT true,
    "require_comment" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "approval_workflow_stage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_stage_assignee" (
    "stage_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,

    CONSTRAINT "approval_stage_assignee_pkey" PRIMARY KEY ("stage_id","user_id")
);

-- CreateIndex
CREATE INDEX "approval_workflow_organization_id_type_status_idx" ON "approval_workflow"("organization_id", "type", "status");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflow_organization_id_type_version_key" ON "approval_workflow"("organization_id", "type", "version");

-- CreateIndex
CREATE UNIQUE INDEX "approval_workflow_stage_workflow_id_position_key" ON "approval_workflow_stage"("workflow_id", "position");

-- CreateIndex
CREATE INDEX "approval_stage_assignee_user_id_idx" ON "approval_stage_assignee"("user_id");

-- CreateIndex
CREATE INDEX "approval_request_workflow_id_idx" ON "approval_request"("workflow_id");

-- CreateIndex
CREATE INDEX "approval_step_stage_id_idx" ON "approval_step"("stage_id");

-- AddForeignKey
ALTER TABLE "approval_request" ADD CONSTRAINT "approval_request_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflow"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_step" ADD CONSTRAINT "approval_step_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "approval_workflow_stage"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_workflow_stage" ADD CONSTRAINT "approval_workflow_stage_workflow_id_fkey" FOREIGN KEY ("workflow_id") REFERENCES "approval_workflow"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_workflow_stage" ADD CONSTRAINT "approval_workflow_stage_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_stage_assignee" ADD CONSTRAINT "approval_stage_assignee_stage_id_fkey" FOREIGN KEY ("stage_id") REFERENCES "approval_workflow_stage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_stage_assignee" ADD CONSTRAINT "approval_stage_assignee_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "user"("id") ON DELETE CASCADE ON UPDATE CASCADE;
