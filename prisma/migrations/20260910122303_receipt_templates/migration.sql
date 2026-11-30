-- Receipt templates: a venue picks one of four bill layouts and configures it.
--
-- Additive and defaulted on both bill-config tables, which is what makes this safe to deploy
-- ahead of the frontends: every existing row reads back as 'CLASSIC' — the slip the product
-- printed before templates existed — so the paper coming out of every till is unchanged until
-- someone deliberately picks another layout.
--
-- `receipt_template` is TEXT rather than an enum for the same reason `paper_size` is: the set
-- of layouts is a product decision, validated at the zod edge in
-- `src/modules/pos/modules/_shared/receipt-template.schema.ts`, and adding a fifth should not
-- require a migration plus a deploy-ordering dance.
--
-- `template_options` is keyed BY TEMPLATE ID (`{"LAO_BILINGUAL": {...}}`) so auditioning a
-- layout does not discard the settings of the one you came from. It is replaced wholesale on
-- update, never deep-merged.
--
-- `phone` and `tax_id` are facts about the outlet, not options of one template — the Lao
-- ledger prints the phone under the shop name and the tax invoice prints both.

-- AlterTable
ALTER TABLE "outlet_bill_config" ADD COLUMN     "phone" TEXT,
ADD COLUMN     "receipt_template" TEXT NOT NULL DEFAULT 'CLASSIC',
ADD COLUMN     "tax_id" TEXT,
ADD COLUMN     "template_options" JSONB NOT NULL DEFAULT '{}';

-- AlterTable
ALTER TABLE "outlet_branch_bill_config" ADD COLUMN     "phone" TEXT,
ADD COLUMN     "receipt_template" TEXT NOT NULL DEFAULT 'CLASSIC',
ADD COLUMN     "tax_id" TEXT,
ADD COLUMN     "template_options" JSONB NOT NULL DEFAULT '{}';
