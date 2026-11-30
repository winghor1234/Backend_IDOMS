-- Kitchen-acknowledged quantity: what the KDS "Deleted" row is derived from.
--
-- `kitchen_qty` is stamped at a line's first fire and moved afterwards only by a cook pressing
-- "Got it" on the KDS. The board shows a "stop making this" notice whenever the order asks for
-- fewer units than the kitchen was told (a void, a cancel, an un-fire, a quantity cut), so none
-- of the writers that remove food has to know the KDS exists. See `kds/kds.removals.ts`.
--
-- Additive only: four nullable/defaulted columns, no index (every read is already narrowed by
-- the `fired_at` / order indexes before it looks at these).

-- AlterTable
ALTER TABLE "sale_order_line" ADD COLUMN     "kitchen_ack_at" TIMESTAMP(3),
ADD COLUMN     "kitchen_ack_by" BIGINT,
ADD COLUMN     "kitchen_qty" INTEGER,
ADD COLUMN     "kitchen_removed_qty" INTEGER NOT NULL DEFAULT 0;

-- Backfill ONLY the dishes a kitchen is making right now, so a void in the first minutes after
-- deploy still reaches the board. Removed, served, old, and already-cancelled lines stay NULL on
-- purpose: stamping them would resurface every recent void as a fresh notice at deploy time.
UPDATE "sale_order_line" AS l
SET "kitchen_qty" = COALESCE(l."quantity", 1)
FROM "sale_order" AS o
WHERE o."id" = l."sale_order_id"
  AND l."fired_at" > now() - interval '2 days'
  AND l."deleted_at" IS NULL
  AND l."line_status" IN ('COOKING', 'READY')
  AND o."deleted_at" IS NULL
  AND (o."status" IS NULL OR o."status" NOT IN ('CANCELLED', 'VOIDED', 'REFUNDED', 'REFUND', 'PARTIAL_REFUND'));
