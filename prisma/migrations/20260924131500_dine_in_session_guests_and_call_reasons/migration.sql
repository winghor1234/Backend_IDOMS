-- Dine-in redesign: who opened a seating and for how many, and why a guest called.
-- All additive and nullable; NULL keeps every existing row reading exactly as before.

-- AlterTable
ALTER TABLE "modules_service_call" ADD COLUMN     "payment_hint" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "requested_by" BIGINT;

-- AlterTable
ALTER TABLE "modules_table_session" ADD COLUMN     "guest_count" INTEGER,
ADD COLUMN     "opened_by" BIGINT;
