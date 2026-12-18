-- CreateEnum
CREATE TYPE "ComplaintCategory" AS ENUM ('WATER', 'AIR', 'NOISE', 'WASTE', 'LAND', 'OTHER');

-- CreateEnum
CREATE TYPE "ComplaintPriority" AS ENUM ('CRITICAL', 'HIGH', 'MEDIUM', 'LOW');

-- CreateEnum
CREATE TYPE "ComplaintChannel" AS ENUM ('PHONE', 'WALK_IN', 'LETTER', 'ONLINE');

-- CreateEnum
CREATE TYPE "ComplaintStatus" AS ENUM ('NEW', 'RECEIVED', 'REVIEWING', 'ASSIGNED', 'INVESTIGATING', 'RESOLVED', 'REJECTED', 'CLOSED');

-- CreateEnum
CREATE TYPE "ComplaintOutcome" AS ENUM ('SUBSTANTIATED', 'PARTIAL', 'UNSUBSTANTIATED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ComplaintActivity" AS ENUM ('SITE_VISIT', 'INTERVIEW', 'SAMPLING', 'CALL', 'DOCUMENT_CHECK');

-- CreateTable
CREATE TABLE "complaint" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "category" "ComplaintCategory" NOT NULL,
    "priority" "ComplaintPriority" NOT NULL,
    "channel" "ComplaintChannel" NOT NULL,
    "description" VARCHAR(4000) NOT NULL,
    "request" VARCHAR(1000),
    "place" VARCHAR(300),
    "incident_date" DATE,
    "received_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "project_id" BIGINT,
    "is_anonymous" BOOLEAN NOT NULL DEFAULT false,
    "complainant_name" VARCHAR(200),
    "complainant_phone" VARCHAR(40),
    "complainant_email" VARCHAR(200),
    "status" "ComplaintStatus" NOT NULL DEFAULT 'NEW',
    "officer_id" BIGINT,
    "outcome" "ComplaintOutcome",
    "summary" VARCHAR(2000),
    "actions" VARCHAR(2000),
    "action_due" DATE,
    "decided_at" TIMESTAMP(3),
    "decided_by" BIGINT,
    "closed_at" TIMESTAMP(3),
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "complaint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_entry" (
    "id" BIGSERIAL NOT NULL,
    "complaint_id" BIGINT NOT NULL,
    "activity" "ComplaintActivity" NOT NULL,
    "date" DATE NOT NULL,
    "note" VARCHAR(2000) NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_entry_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "complaint_file" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "complaint_id" BIGINT NOT NULL,
    "file_id" BIGINT NOT NULL,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "complaint_file_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "complaint_organization_id_status_idx" ON "complaint"("organization_id", "status");

-- CreateIndex
CREATE INDEX "complaint_organization_id_received_date_idx" ON "complaint"("organization_id", "received_date");

-- CreateIndex
CREATE INDEX "complaint_project_id_idx" ON "complaint"("project_id");

-- CreateIndex
CREATE INDEX "complaint_officer_id_idx" ON "complaint"("officer_id");

-- CreateIndex
CREATE UNIQUE INDEX "complaint_organization_id_code_key" ON "complaint"("organization_id", "code");

-- CreateIndex
CREATE INDEX "complaint_entry_complaint_id_idx" ON "complaint_entry"("complaint_id");

-- CreateIndex
CREATE INDEX "complaint_file_complaint_id_idx" ON "complaint_file"("complaint_id");

-- AddForeignKey
ALTER TABLE "complaint" ADD CONSTRAINT "complaint_project_id_fkey" FOREIGN KEY ("project_id") REFERENCES "project"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_entry" ADD CONSTRAINT "complaint_entry_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaint"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "complaint_file" ADD CONSTRAINT "complaint_file_complaint_id_fkey" FOREIGN KEY ("complaint_id") REFERENCES "complaint"("id") ON DELETE CASCADE ON UPDATE CASCADE;
