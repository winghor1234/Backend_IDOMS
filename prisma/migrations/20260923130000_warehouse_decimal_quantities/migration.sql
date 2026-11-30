-- Warehouse quantities become decimal, like the stock they move: a transfer of 2.5 kg, a PO line
-- of 1.5 L and a damage of 0.5 kg were all refused (or truncated) by these INT columns while
-- `modules_inventory.current_stock` itself has been DOUBLE PRECISION since 20260919064218.
--
-- Widening only: every INT is exactly representable as DOUBLE PRECISION, so no value changes.

-- AlterTable
ALTER TABLE "modules_inventory_damage" ALTER COLUMN "quantity" SET DEFAULT 0,
ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_purchase_order_line" ALTER COLUMN "quantity_ordered" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "quantity_received" SET DEFAULT 0,
ALTER COLUMN "quantity_received" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_purchase_order_receipt_line" ALTER COLUMN "quantity" SET DEFAULT 0,
ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "damaged_quantity" SET DEFAULT 0,
ALTER COLUMN "damaged_quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_stock_receipt" ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_stock_request_line" ALTER COLUMN "requested_quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "approved_quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "dispatched_quantity" SET DEFAULT 0,
ALTER COLUMN "dispatched_quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "received_quantity" SET DEFAULT 0,
ALTER COLUMN "received_quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "damaged_quantity" SET DEFAULT 0,
ALTER COLUMN "damaged_quantity" SET DATA TYPE DOUBLE PRECISION;

-- AlterTable
ALTER TABLE "modules_stock_transfer_line" ALTER COLUMN "quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "received_quantity" SET DATA TYPE DOUBLE PRECISION,
ALTER COLUMN "damaged_quantity" SET DEFAULT 0,
ALTER COLUMN "damaged_quantity" SET DATA TYPE DOUBLE PRECISION;

