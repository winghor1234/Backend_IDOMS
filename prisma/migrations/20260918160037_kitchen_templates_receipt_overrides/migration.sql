-- AlterTable
ALTER TABLE "modules_kitchen" ADD COLUMN     "ticket_template" TEXT;

-- AlterTable
ALTER TABLE "outlet_bill_config" ADD COLUMN     "kitchen_template" TEXT NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "kitchen_template_options" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "receipt_template_overrides" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "outlet_branch_bill_config" ADD COLUMN     "kitchen_template" TEXT NOT NULL DEFAULT 'STANDARD',
ADD COLUMN     "kitchen_template_options" JSONB NOT NULL DEFAULT '{}',
ADD COLUMN     "receipt_template_overrides" JSONB NOT NULL DEFAULT '{}';
