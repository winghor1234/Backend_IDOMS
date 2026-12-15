-- CreateEnum
CREATE TYPE "PeriodPlanStatus" AS ENUM ('DRAFT', 'ACTIVE');

-- CreateTable
CREATE TABLE "period_plan" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "fiscal_year" INTEGER NOT NULL,
    "frequency" "Frequency" NOT NULL,
    "due_day" INTEGER NOT NULL,
    "grace_days" INTEGER NOT NULL DEFAULT 0,
    "annual_deadline" DATE NOT NULL,
    "sectors" "Sector"[],
    "advance_days" INTEGER[],
    "status" "PeriodPlanStatus" NOT NULL DEFAULT 'DRAFT',
    "published_at" TIMESTAMP(3),
    "published_by" BIGINT,
    "created_by" BIGINT,
    "updated_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "period_plan_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_period" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "plan_id" BIGINT NOT NULL,
    "code" VARCHAR(32) NOT NULL,
    "name" VARCHAR(160) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_period_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "period_plan_organization_id_fiscal_year_status_idx" ON "period_plan"("organization_id", "fiscal_year", "status");

-- CreateIndex
CREATE INDEX "payment_period_organization_id_due_date_idx" ON "payment_period"("organization_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "payment_period_organization_id_code_key" ON "payment_period"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "payment_period_plan_id_period_start_key" ON "payment_period"("plan_id", "period_start");

-- AddForeignKey
ALTER TABLE "payment_period" ADD CONSTRAINT "payment_period_plan_id_fkey" FOREIGN KEY ("plan_id") REFERENCES "period_plan"("id") ON DELETE CASCADE ON UPDATE CASCADE;
