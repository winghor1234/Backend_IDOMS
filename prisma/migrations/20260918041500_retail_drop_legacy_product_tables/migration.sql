-- Retail cutover, step 3 of 3: DROP the legacy product tables.
--
-- `retail_products_domain` created the `retail_*` family and `retail_cutover_copy` copied every
-- row across (ids preserved). Nothing has read or written these nine tables since the
-- `/modules/products` mount swapped to the retail module, so they go — FK drops first, then the
-- tables. No data moves here; a row-count comparison old vs new (all retail counts >= legacy)
-- is part of the cutover checklist, run before this migration is applied.
--
-- Nothing in this file was hand-edited away from `migrate diff` except this header: every
-- statement is a drop, there is no rename to protect.

-- DropForeignKey
ALTER TABLE "modules_product" DROP CONSTRAINT "modules_product_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_batch" DROP CONSTRAINT "modules_product_batch_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_batch" DROP CONSTRAINT "modules_product_batch_modules_variant_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_channel_price" DROP CONSTRAINT "modules_product_channel_price_channel_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_channel_price" DROP CONSTRAINT "modules_product_channel_price_product_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_channel_price" DROP CONSTRAINT "modules_product_channel_price_variant_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_media" DROP CONSTRAINT "modules_product_media_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_stock_item" DROP CONSTRAINT "modules_product_stock_item_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_product_stock_movement" DROP CONSTRAINT "modules_product_stock_movement_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_variant" DROP CONSTRAINT "modules_variant_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_variant_stock_item" DROP CONSTRAINT "modules_variant_stock_item_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_variant_stock_item" DROP CONSTRAINT "modules_variant_stock_item_modules_variant_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_modules_product" DROP CONSTRAINT "sale_order_line_modules_product_modules_product_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_modules_product" DROP CONSTRAINT "sale_order_line_modules_product_sale_order_line_id_fkey";

-- DropTable
DROP TABLE "modules_product";

-- DropTable
DROP TABLE "modules_product_batch";

-- DropTable
DROP TABLE "modules_product_channel_price";

-- DropTable
DROP TABLE "modules_product_media";

-- DropTable
DROP TABLE "modules_product_stock_item";

-- DropTable
DROP TABLE "modules_product_stock_movement";

-- DropTable
DROP TABLE "modules_variant";

-- DropTable
DROP TABLE "modules_variant_stock_item";

-- DropTable
DROP TABLE "sale_order_line_modules_product";

