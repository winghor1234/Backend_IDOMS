-- AlterTable
ALTER TABLE "branch" ADD COLUMN     "pos_mode" TEXT NOT NULL DEFAULT 'RESTAURANT';

-- AlterTable
ALTER TABLE "category" ADD COLUMN     "scope" TEXT NOT NULL DEFAULT 'ALL';

-- CreateTable
CREATE TABLE "retail_product" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "category_id" BIGINT,
    "supplier_id" BIGINT,
    "name" TEXT NOT NULL,
    "sku" TEXT,
    "barcode" TEXT,
    "description" TEXT,
    "brand" TEXT,
    "unit_code" TEXT NOT NULL DEFAULT 'pcs',
    "track_stock" BOOLEAN NOT NULL DEFAULT true,
    "batch_tracking" BOOLEAN NOT NULL DEFAULT false,
    "expiry_warn_days" INTEGER,
    "price_sale" INTEGER,
    "price_cost" INTEGER,
    "compare_at_price" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "on_sale" BOOLEAN NOT NULL DEFAULT true,
    "mark_as_new" BOOLEAN NOT NULL DEFAULT false,
    "mark_as_promotion" BOOLEAN NOT NULL DEFAULT false,
    "is_recommended" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "tags" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "branch_ids" BIGINT[] DEFAULT ARRAY[]::BIGINT[],
    "low_stock_threshold" INTEGER,
    "limit_selling_time" BOOLEAN NOT NULL DEFAULT false,
    "selling_windows" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "retail_product_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_variant" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "name" TEXT NOT NULL,
    "options" JSONB NOT NULL DEFAULT '{}',
    "sku" TEXT,
    "barcode" TEXT,
    "price_adjustment" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "retail_variant_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_pack" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "pack_qty" INTEGER NOT NULL,
    "barcode" TEXT,
    "sku" TEXT,
    "price_sale" INTEGER,
    "is_sellable" BOOLEAN NOT NULL DEFAULT true,
    "is_receive_default" BOOLEAN NOT NULL DEFAULT false,
    "display_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),
    "deleted_by" BIGINT,

    CONSTRAINT "retail_pack_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_product_media" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "file_id" BIGINT,
    "is_cover" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_product_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_channel_price" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "channel_id" BIGINT NOT NULL,
    "branch_id" BIGINT NOT NULL DEFAULT 0,
    "price" INTEGER,
    "is_available" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_channel_price_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_stock" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "branch_id" BIGINT NOT NULL,
    "on_hand" INTEGER NOT NULL DEFAULT 0,
    "reorder_point" INTEGER,
    "reorder_qty" INTEGER,
    "avg_cost" INTEGER,
    "last_cost" INTEGER,
    "last_counted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_stock_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_stock_lot" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "branch_id" BIGINT NOT NULL,
    "batch_no" TEXT,
    "manufacturing_date" TIMESTAMP(3),
    "expiry_date" TIMESTAMP(3),
    "qty_received" INTEGER NOT NULL DEFAULT 0,
    "qty_remaining" INTEGER NOT NULL DEFAULT 0,
    "unit_cost" INTEGER NOT NULL DEFAULT 0,
    "supplier_id" BIGINT,
    "received_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "document_id" BIGINT,
    "notes" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "retail_stock_lot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_stock_movement" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "branch_id" BIGINT NOT NULL,
    "qty" INTEGER NOT NULL,
    "qty_after" INTEGER,
    "type" TEXT NOT NULL,
    "reason_code" TEXT,
    "unit_cost" INTEGER,
    "lot_id" BIGINT,
    "document_id" BIGINT,
    "reference" TEXT,
    "note" TEXT,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_stock_movement_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_stock_document" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "number" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "branch_id" BIGINT NOT NULL,
    "to_branch_id" BIGINT,
    "supplier_id" BIGINT,
    "reference" TEXT,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'POSTED',
    "posted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "line_count" INTEGER NOT NULL DEFAULT 0,
    "total_cost" INTEGER NOT NULL DEFAULT 0,
    "created_by" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_stock_document_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_stock_document_line" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "document_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT NOT NULL,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "retail_pack_id" BIGINT,
    "qty" INTEGER NOT NULL,
    "pack_qty" INTEGER NOT NULL DEFAULT 1,
    "base_qty" INTEGER NOT NULL,
    "unit_cost" INTEGER,
    "batch_no" TEXT,
    "manufacturing_date" TIMESTAMP(3),
    "expiry_date" TIMESTAMP(3),
    "lot_id" BIGINT,
    "expected_qty" INTEGER,
    "counted_qty" INTEGER,
    "reason_code" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_stock_document_line_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "retail_settings" (
    "id" BIGSERIAL NOT NULL,
    "organization_id" BIGINT NOT NULL,
    "negative_stock_policy" TEXT NOT NULL DEFAULT 'WARN',
    "expiry_warn_days" INTEGER NOT NULL DEFAULT 7,
    "default_unit_code" TEXT NOT NULL DEFAULT 'pcs',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "retail_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_order_line_retail_product" (
    "id" BIGSERIAL NOT NULL,
    "sale_order_line_id" BIGINT NOT NULL,
    "retail_product_id" BIGINT,
    "retail_variant_id" BIGINT NOT NULL DEFAULT 0,
    "retail_pack_id" BIGINT,
    "pack_qty" INTEGER NOT NULL DEFAULT 1,
    "base_qty" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_order_line_retail_product_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "retail_product_organization_id_status_idx" ON "retail_product"("organization_id", "status");

-- CreateIndex
CREATE INDEX "retail_product_organization_id_category_id_idx" ON "retail_product"("organization_id", "category_id");

-- CreateIndex
CREATE INDEX "retail_product_organization_id_supplier_id_idx" ON "retail_product"("organization_id", "supplier_id");

-- CreateIndex
CREATE INDEX "retail_product_organization_id_on_sale_idx" ON "retail_product"("organization_id", "on_sale");

-- CreateIndex
CREATE INDEX "retail_product_organization_id_display_order_idx" ON "retail_product"("organization_id", "display_order");

-- CreateIndex
CREATE INDEX "retail_product_organization_id_deleted_at_idx" ON "retail_product"("organization_id", "deleted_at");

-- CreateIndex
CREATE INDEX "retail_product_branch_ids_idx" ON "retail_product" USING GIN ("branch_ids");

-- CreateIndex
CREATE INDEX "retail_product_name_sku_barcode_idx" ON "retail_product" USING GIN ("name" gin_trgm_ops, "sku" gin_trgm_ops, "barcode" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "retail_product_organization_id_barcode_key" ON "retail_product"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "retail_variant_retail_product_id_idx" ON "retail_variant"("retail_product_id");

-- CreateIndex
CREATE INDEX "retail_variant_organization_id_idx" ON "retail_variant"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "retail_variant_organization_id_barcode_key" ON "retail_variant"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "retail_pack_retail_product_id_idx" ON "retail_pack"("retail_product_id");

-- CreateIndex
CREATE INDEX "retail_pack_organization_id_idx" ON "retail_pack"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "retail_pack_organization_id_barcode_key" ON "retail_pack"("organization_id", "barcode");

-- CreateIndex
CREATE INDEX "retail_product_media_retail_product_id_idx" ON "retail_product_media"("retail_product_id");

-- CreateIndex
CREATE INDEX "retail_product_media_organization_id_idx" ON "retail_product_media"("organization_id");

-- CreateIndex
CREATE INDEX "retail_channel_price_channel_id_idx" ON "retail_channel_price"("channel_id");

-- CreateIndex
CREATE INDEX "retail_channel_price_branch_id_idx" ON "retail_channel_price"("branch_id");

-- CreateIndex
CREATE INDEX "retail_channel_price_organization_id_idx" ON "retail_channel_price"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "retail_channel_price_cell_key" ON "retail_channel_price"("retail_product_id", "retail_variant_id", "channel_id", "branch_id");

-- CreateIndex
CREATE INDEX "retail_stock_organization_id_branch_id_idx" ON "retail_stock"("organization_id", "branch_id");

-- CreateIndex
CREATE INDEX "retail_stock_branch_id_idx" ON "retail_stock"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "retail_stock_cell_key" ON "retail_stock"("retail_product_id", "retail_variant_id", "branch_id");

-- CreateIndex
CREATE INDEX "retail_stock_lot_organization_id_retail_product_id_retail_v_idx" ON "retail_stock_lot"("organization_id", "retail_product_id", "retail_variant_id", "branch_id", "expiry_date");

-- CreateIndex
CREATE INDEX "retail_stock_lot_organization_id_status_expiry_date_idx" ON "retail_stock_lot"("organization_id", "status", "expiry_date");

-- CreateIndex
CREATE INDEX "retail_stock_lot_organization_id_branch_id_expiry_date_idx" ON "retail_stock_lot"("organization_id", "branch_id", "expiry_date");

-- CreateIndex
CREATE INDEX "retail_stock_lot_document_id_idx" ON "retail_stock_lot"("document_id");

-- CreateIndex
CREATE INDEX "retail_stock_movement_organization_id_retail_product_id_ret_idx" ON "retail_stock_movement"("organization_id", "retail_product_id", "retail_variant_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "retail_stock_movement_organization_id_branch_id_created_at_idx" ON "retail_stock_movement"("organization_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "retail_stock_movement_organization_id_type_reference_idx" ON "retail_stock_movement"("organization_id", "type", "reference");

-- CreateIndex
CREATE INDEX "retail_stock_movement_lot_id_idx" ON "retail_stock_movement"("lot_id");

-- CreateIndex
CREATE INDEX "retail_stock_movement_document_id_idx" ON "retail_stock_movement"("document_id");

-- CreateIndex
CREATE INDEX "retail_stock_document_organization_id_kind_posted_at_idx" ON "retail_stock_document"("organization_id", "kind", "posted_at");

-- CreateIndex
CREATE INDEX "retail_stock_document_organization_id_branch_id_posted_at_idx" ON "retail_stock_document"("organization_id", "branch_id", "posted_at");

-- CreateIndex
CREATE UNIQUE INDEX "retail_stock_document_organization_id_number_key" ON "retail_stock_document"("organization_id", "number");

-- CreateIndex
CREATE INDEX "retail_stock_document_line_document_id_idx" ON "retail_stock_document_line"("document_id");

-- CreateIndex
CREATE INDEX "retail_stock_document_line_organization_id_retail_product_i_idx" ON "retail_stock_document_line"("organization_id", "retail_product_id");

-- CreateIndex
CREATE UNIQUE INDEX "retail_settings_organization_id_key" ON "retail_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "sale_order_line_retail_product_sale_order_line_id_key" ON "sale_order_line_retail_product"("sale_order_line_id");

-- CreateIndex
CREATE INDEX "sale_order_line_retail_product_retail_product_id_idx" ON "sale_order_line_retail_product"("retail_product_id");

-- CreateIndex
CREATE INDEX "sale_order_line_retail_product_retail_pack_id_idx" ON "sale_order_line_retail_product"("retail_pack_id");

-- CreateIndex
CREATE INDEX "category_organization_id_scope_idx" ON "category"("organization_id", "scope");

-- AddForeignKey
ALTER TABLE "retail_variant" ADD CONSTRAINT "retail_variant_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_pack" ADD CONSTRAINT "retail_pack_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_product_media" ADD CONSTRAINT "retail_product_media_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_channel_price" ADD CONSTRAINT "retail_channel_price_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_channel_price" ADD CONSTRAINT "retail_channel_price_channel_id_fkey" FOREIGN KEY ("channel_id") REFERENCES "modules_sales_channel"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock" ADD CONSTRAINT "retail_stock_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_lot" ADD CONSTRAINT "retail_stock_lot_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_lot" ADD CONSTRAINT "retail_stock_lot_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "retail_stock_document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_movement" ADD CONSTRAINT "retail_stock_movement_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_movement" ADD CONSTRAINT "retail_stock_movement_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "retail_stock_document"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_document_line" ADD CONSTRAINT "retail_stock_document_line_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "retail_stock_document"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retail_stock_document_line" ADD CONSTRAINT "retail_stock_document_line_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_retail_product" ADD CONSTRAINT "sale_order_line_retail_product_sale_order_line_id_fkey" FOREIGN KEY ("sale_order_line_id") REFERENCES "sale_order_line"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_order_line_retail_product" ADD CONSTRAINT "sale_order_line_retail_product_retail_product_id_fkey" FOREIGN KEY ("retail_product_id") REFERENCES "retail_product"("id") ON DELETE SET NULL ON UPDATE CASCADE;
