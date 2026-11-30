-- Cleanup: remove every table, enum and column that only served the deleted POS / retail /
-- loyalty / billing / subscription / promotion / program / e-Tax / equipment modules.
--
--   * 170 tables dropped (with their foreign keys and indexes)
--   * 5 enum types dropped (Program*)
--   * customer: 37 loyalty / roll-up / CRM columns dropped (+ 4 indexes on them)
--   * branch: `pos_mode` and `slug` dropped (+ the (organization_id, slug) unique index)
--   * the trigger function left behind by the equipment migrations is dropped by hand,
--     because Prisma does not track functions
--
-- DESTRUCTIVE: all rows in the dropped tables and columns are deleted, irreversibly. Do NOT run
-- this against a database that still holds data you need from the removed modules.

-- DropForeignKey
ALTER TABLE "district" DROP CONSTRAINT "district_province_id_fkey";

-- DropForeignKey
ALTER TABLE "entitlement_override" DROP CONSTRAINT "entitlement_override_organization_id_fkey";

-- DropForeignKey
ALTER TABLE "etax_attempt" DROP CONSTRAINT "etax_attempt_etax_invoice_id_fkey";

-- DropForeignKey
ALTER TABLE "loyalty_earn_rule" DROP CONSTRAINT "loyalty_earn_rule_loyalty_policy_id_fkey";

-- DropForeignKey
ALTER TABLE "loyalty_tier" DROP CONSTRAINT "loyalty_tier_loyalty_policy_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_attendance_correction" DROP CONSTRAINT "modules_attendance_correction_entry_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_attendance_event" DROP CONSTRAINT "modules_attendance_event_entry_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_cash_handover" DROP CONSTRAINT "modules_cash_handover_shift_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_cash_handover_denomination" DROP CONSTRAINT "modules_cash_handover_denomination_cash_handover_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_cash_handover_event" DROP CONSTRAINT "modules_cash_handover_event_cash_handover_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_cash_handover_line" DROP CONSTRAINT "modules_cash_handover_line_cash_handover_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_cash_movement" DROP CONSTRAINT "modules_cash_movement_cash_handover_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_channel_setting" DROP CONSTRAINT "modules_combo_channel_setting_channel_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_channel_setting" DROP CONSTRAINT "modules_combo_channel_setting_combo_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_component" DROP CONSTRAINT "modules_combo_component_combo_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_option" DROP CONSTRAINT "modules_combo_option_component_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_option_modifier" DROP CONSTRAINT "modules_combo_option_modifier_combo_option_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_combo_option_variant" DROP CONSTRAINT "modules_combo_option_variant_combo_option_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment" DROP CONSTRAINT "modules_equipment_category_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment" DROP CONSTRAINT "modules_equipment_replaces_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_assignment_line" DROP CONSTRAINT "modules_equipment_assignment_line_assignment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_assignment_line" DROP CONSTRAINT "modules_equipment_assignment_line_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_attachment" DROP CONSTRAINT "modules_equipment_attachment_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_attachment" DROP CONSTRAINT "modules_equipment_attachment_event_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_category" DROP CONSTRAINT "modules_equipment_category_parent_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_damage" DROP CONSTRAINT "modules_equipment_damage_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_event" DROP CONSTRAINT "modules_equipment_event_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_maintenance" DROP CONSTRAINT "modules_equipment_maintenance_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_payment" DROP CONSTRAINT "modules_equipment_payment_assignment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_replacement" DROP CONSTRAINT "modules_equipment_replacement_new_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_replacement" DROP CONSTRAINT "modules_equipment_replacement_old_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_transfer_line" DROP CONSTRAINT "modules_equipment_transfer_line_destination_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_transfer_line" DROP CONSTRAINT "modules_equipment_transfer_line_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_equipment_transfer_line" DROP CONSTRAINT "modules_equipment_transfer_line_transfer_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_gas_cylinder" DROP CONSTRAINT "modules_gas_cylinder_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_gas_refill" DROP CONSTRAINT "modules_gas_refill_cylinder_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_gas_usage" DROP CONSTRAINT "modules_gas_usage_connected_to_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_gas_usage" DROP CONSTRAINT "modules_gas_usage_cylinder_equipment_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory" DROP CONSTRAINT "modules_inventory_supplier_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_batch" DROP CONSTRAINT "modules_inventory_batch_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_damage" DROP CONSTRAINT "modules_inventory_damage_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_damage" DROP CONSTRAINT "modules_inventory_damage_stock_movement_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_kitchen_stock" DROP CONSTRAINT "modules_inventory_kitchen_stock_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_media" DROP CONSTRAINT "modules_inventory_media_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_sub_item" DROP CONSTRAINT "modules_inventory_sub_item_parent_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_sub_item_source" DROP CONSTRAINT "modules_inventory_sub_item_source_source_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_sub_item_source" DROP CONSTRAINT "modules_inventory_sub_item_source_sub_item_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_supplier" DROP CONSTRAINT "modules_inventory_supplier_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_inventory_supplier" DROP CONSTRAINT "modules_inventory_supplier_supplier_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_channel_setting" DROP CONSTRAINT "modules_menu_channel_setting_channel_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_channel_setting" DROP CONSTRAINT "modules_menu_channel_setting_modules_menu_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_cost_recipe" DROP CONSTRAINT "modules_menu_cost_recipe_inventory_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_cost_recipe" DROP CONSTRAINT "modules_menu_cost_recipe_menu_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_cost_recipe" DROP CONSTRAINT "modules_menu_cost_recipe_recipe_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_cost_recipe" DROP CONSTRAINT "modules_menu_cost_recipe_sub_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" DROP CONSTRAINT "modules_menu_extra_cost_recipe_extra_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" DROP CONSTRAINT "modules_menu_extra_cost_recipe_inventory_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" DROP CONSTRAINT "modules_menu_extra_cost_recipe_recipe_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_extra_cost_recipe" DROP CONSTRAINT "modules_menu_extra_cost_recipe_sub_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_media" DROP CONSTRAINT "modules_menu_media_modules_menu_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group" DROP CONSTRAINT "modules_menu_modifier_group_modules_menu_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group_option" DROP CONSTRAINT "modules_menu_modifier_group_option_modules_menu_modifier_g_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" DROP CONSTRAINT "modules_menu_mod_cost_recipe_inventory_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" DROP CONSTRAINT "modules_menu_mod_cost_recipe_option_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" DROP CONSTRAINT "modules_menu_mod_cost_recipe_recipe_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_modifier_group_option_cost_recipe" DROP CONSTRAINT "modules_menu_mod_cost_recipe_sub_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_option_channel_price" DROP CONSTRAINT "modules_menu_option_channel_price_channel_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_option_channel_price" DROP CONSTRAINT "modules_menu_option_channel_price_menu_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_option_channel_price" DROP CONSTRAINT "modules_menu_option_channel_price_option_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_portion_set_member" DROP CONSTRAINT "modules_menu_portion_set_member_modules_menu_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_portion_set_member" DROP CONSTRAINT "modules_menu_portion_set_member_portion_set_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_menu_portion_set_size" DROP CONSTRAINT "modules_menu_portion_set_size_portion_set_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_batch" DROP CONSTRAINT "modules_prep_batch_prep_item_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_batch_line" DROP CONSTRAINT "modules_prep_batch_line_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_batch_line" DROP CONSTRAINT "modules_prep_batch_line_prep_batch_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_item" DROP CONSTRAINT "modules_prep_item_output_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_item_line" DROP CONSTRAINT "modules_prep_item_line_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_item_line" DROP CONSTRAINT "modules_prep_item_line_modules_inventory_sub_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_prep_item_line" DROP CONSTRAINT "modules_prep_item_line_prep_item_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_print_branch_route" DROP CONSTRAINT "modules_print_branch_route_bridge_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_print_device_pairing" DROP CONSTRAINT "modules_print_device_pairing_bridge_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_print_job" DROP CONSTRAINT "modules_print_job_bridge_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_print_job_payload" DROP CONSTRAINT "modules_print_job_payload_job_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order" DROP CONSTRAINT "modules_purchase_order_supplier_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order_line" DROP CONSTRAINT "modules_purchase_order_line_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order_line" DROP CONSTRAINT "modules_purchase_order_line_purchase_order_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order_receipt" DROP CONSTRAINT "modules_purchase_order_receipt_purchase_order_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order_receipt_line" DROP CONSTRAINT "modules_purchase_order_receipt_line_purchase_order_line_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_purchase_order_receipt_line" DROP CONSTRAINT "modules_purchase_order_receipt_line_receipt_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_recipe_line" DROP CONSTRAINT "modules_recipe_line_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_recipe_line" DROP CONSTRAINT "modules_recipe_line_modules_inventory_sub_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_recipe_line" DROP CONSTRAINT "modules_recipe_line_modules_recipe_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_recipe_line" DROP CONSTRAINT "modules_recipe_line_recipe_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_reservation" DROP CONSTRAINT "modules_reservation_table_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_reservation_media" DROP CONSTRAINT "modules_reservation_media_modules_reservation_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_sale_order_discount" DROP CONSTRAINT "modules_sale_order_discount_sale_order_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_sale_order_discount" DROP CONSTRAINT "modules_sale_order_discount_sale_order_line_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_sales_channel_media" DROP CONSTRAINT "modules_sales_channel_media_modules_sales_channel_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_movement" DROP CONSTRAINT "modules_stock_movement_modules_inventory_batch_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_movement" DROP CONSTRAINT "modules_stock_movement_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_receipt" DROP CONSTRAINT "modules_stock_receipt_modules_inventory_batch_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_receipt" DROP CONSTRAINT "modules_stock_receipt_modules_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_receipt" DROP CONSTRAINT "modules_stock_receipt_modules_purchase_order_receipt_line__fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_receipt" DROP CONSTRAINT "modules_stock_receipt_stock_movement_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_receipt" DROP CONSTRAINT "modules_stock_receipt_supplier_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_request" DROP CONSTRAINT "modules_stock_request_parent_request_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_request_event" DROP CONSTRAINT "modules_stock_request_event_request_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_request_line" DROP CONSTRAINT "modules_stock_request_line_destination_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_request_line" DROP CONSTRAINT "modules_stock_request_line_request_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_request_line" DROP CONSTRAINT "modules_stock_request_line_source_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_transfer_line" DROP CONSTRAINT "modules_stock_transfer_line_destination_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_transfer_line" DROP CONSTRAINT "modules_stock_transfer_line_source_inventory_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_stock_transfer_line" DROP CONSTRAINT "modules_stock_transfer_line_transfer_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_table_media" DROP CONSTRAINT "modules_table_media_modules_table_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_table_session" DROP CONSTRAINT "modules_table_session_table_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_time_clock_entry" DROP CONSTRAINT "modules_time_clock_entry_shift_id_fkey";

-- DropForeignKey
ALTER TABLE "modules_tip_preset" DROP CONSTRAINT "modules_tip_preset_config_id_fkey";

-- DropForeignKey
ALTER TABLE "program_release" DROP CONSTRAINT "program_release_program_id_fkey";

-- DropForeignKey
ALTER TABLE "program_release_asset" DROP CONSTRAINT "program_release_asset_release_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_channel_price" DROP CONSTRAINT "retail_channel_price_channel_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_channel_price" DROP CONSTRAINT "retail_channel_price_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_pack" DROP CONSTRAINT "retail_pack_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_product_media" DROP CONSTRAINT "retail_product_media_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock" DROP CONSTRAINT "retail_stock_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_document_line" DROP CONSTRAINT "retail_stock_document_line_document_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_document_line" DROP CONSTRAINT "retail_stock_document_line_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_lot" DROP CONSTRAINT "retail_stock_lot_document_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_lot" DROP CONSTRAINT "retail_stock_lot_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_movement" DROP CONSTRAINT "retail_stock_movement_document_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_stock_movement" DROP CONSTRAINT "retail_stock_movement_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "retail_variant" DROP CONSTRAINT "retail_variant_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order" DROP CONSTRAINT "sale_order_session_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line" DROP CONSTRAINT "sale_order_line_sale_order_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_modules_menu" DROP CONSTRAINT "sale_order_line_modules_menu_modules_menu_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_modules_menu" DROP CONSTRAINT "sale_order_line_modules_menu_sale_order_line_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_retail_product" DROP CONSTRAINT "sale_order_line_retail_product_retail_product_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_line_retail_product" DROP CONSTRAINT "sale_order_line_retail_product_sale_order_line_id_fkey";

-- DropForeignKey
ALTER TABLE "sale_order_payment" DROP CONSTRAINT "sale_order_payment_sale_order_id_fkey";

-- DropForeignKey
ALTER TABLE "service_charge_application" DROP CONSTRAINT "service_charge_application_sale_order_id_fkey";

-- DropForeignKey
ALTER TABLE "service_charge_tier" DROP CONSTRAINT "service_charge_tier_branch_service_charge_id_fkey";

-- DropForeignKey
ALTER TABLE "store_credit_ledger_entry" DROP CONSTRAINT "store_credit_ledger_entry_store_credit_account_id_fkey";

-- DropForeignKey
ALTER TABLE "supplier_currency" DROP CONSTRAINT "supplier_currency_supplier_id_fkey";

-- DropForeignKey
ALTER TABLE "supplier_media" DROP CONSTRAINT "supplier_media_supplier_id_fkey";

-- DropIndex
DROP INDEX "branch_organization_id_slug_key";

-- DropIndex
DROP INDEX "customer_organization_id_current_points_balance_idx";

-- DropIndex
DROP INDEX "customer_organization_id_last_visit_at_idx";

-- DropIndex
DROP INDEX "customer_organization_id_loyalty_enrolled_at_idx";

-- DropIndex
DROP INDEX "customer_organization_id_membership_tier_id_idx";

-- AlterTable
ALTER TABLE "branch" DROP COLUMN "pos_mode",
DROP COLUMN "slug";

-- AlterTable
ALTER TABLE "customer" DROP COLUMN "acquisition_at",
DROP COLUMN "acquisition_campaign",
DROP COLUMN "acquisition_source",
DROP COLUMN "address_line",
DROP COLUMN "avg_order_value",
DROP COLUMN "birthday",
DROP COLUMN "company_name",
DROP COLUMN "consent_chat",
DROP COLUMN "consent_chat_at",
DROP COLUMN "consent_email",
DROP COLUMN "consent_email_at",
DROP COLUMN "consent_sms",
DROP COLUMN "consent_sms_at",
DROP COLUMN "current_points_balance",
DROP COLUMN "district",
DROP COLUMN "erasure_completed_at",
DROP COLUMN "erasure_requested_at",
DROP COLUMN "erasure_requested_by",
DROP COLUMN "first_visit_at",
DROP COLUMN "gender",
DROP COLUMN "last_visit_at",
DROP COLUMN "lifetime_points_earned",
DROP COLUMN "lifetime_points_redeemed",
DROP COLUMN "line_user_id",
DROP COLUMN "loyalty_enrolled_at",
DROP COLUMN "membership_tier_id",
DROP COLUMN "merged_into_customer_id",
DROP COLUMN "messenger_psid",
DROP COLUMN "postal_code",
DROP COLUMN "preferred_channel",
DROP COLUMN "province",
DROP COLUMN "referrer_customer_id",
DROP COLUMN "tier_progress_value",
DROP COLUMN "total_orders",
DROP COLUMN "total_spent",
DROP COLUMN "visit_count_30d",
DROP COLUMN "visit_count_90d";

-- DropTable
DROP TABLE "billing_payment_account";

-- DropTable
DROP TABLE "branch_service_charge";

-- DropTable
DROP TABLE "category";

-- DropTable
DROP TABLE "coupon";

-- DropTable
DROP TABLE "coupon_redemption";

-- DropTable
DROP TABLE "display_counter";

-- DropTable
DROP TABLE "district";

-- DropTable
DROP TABLE "entitlement_override";

-- DropTable
DROP TABLE "etax_attempt";

-- DropTable
DROP TABLE "etax_invoice";

-- DropTable
DROP TABLE "etax_org_access";

-- DropTable
DROP TABLE "feature";

-- DropTable
DROP TABLE "guest_cancel_request";

-- DropTable
DROP TABLE "invoice";

-- DropTable
DROP TABLE "invoice_line";

-- DropTable
DROP TABLE "loyalty_account";

-- DropTable
DROP TABLE "loyalty_earn_rule";

-- DropTable
DROP TABLE "loyalty_ledger_entry";

-- DropTable
DROP TABLE "loyalty_policy";

-- DropTable
DROP TABLE "loyalty_program";

-- DropTable
DROP TABLE "loyalty_tier";

-- DropTable
DROP TABLE "modules_attendance_assignment";

-- DropTable
DROP TABLE "modules_attendance_correction";

-- DropTable
DROP TABLE "modules_attendance_day_exception";

-- DropTable
DROP TABLE "modules_attendance_event";

-- DropTable
DROP TABLE "modules_attendance_policy";

-- DropTable
DROP TABLE "modules_branch_price_rule";

-- DropTable
DROP TABLE "modules_cash_handover";

-- DropTable
DROP TABLE "modules_cash_handover_denomination";

-- DropTable
DROP TABLE "modules_cash_handover_event";

-- DropTable
DROP TABLE "modules_cash_handover_line";

-- DropTable
DROP TABLE "modules_cash_movement";

-- DropTable
DROP TABLE "modules_combo";

-- DropTable
DROP TABLE "modules_combo_channel_setting";

-- DropTable
DROP TABLE "modules_combo_component";

-- DropTable
DROP TABLE "modules_combo_option";

-- DropTable
DROP TABLE "modules_combo_option_modifier";

-- DropTable
DROP TABLE "modules_combo_option_variant";

-- DropTable
DROP TABLE "modules_device";

-- DropTable
DROP TABLE "modules_equipment";

-- DropTable
DROP TABLE "modules_equipment_assignment";

-- DropTable
DROP TABLE "modules_equipment_assignment_line";

-- DropTable
DROP TABLE "modules_equipment_attachment";

-- DropTable
DROP TABLE "modules_equipment_category";

-- DropTable
DROP TABLE "modules_equipment_condition_level";

-- DropTable
DROP TABLE "modules_equipment_damage";

-- DropTable
DROP TABLE "modules_equipment_event";

-- DropTable
DROP TABLE "modules_equipment_maintenance";

-- DropTable
DROP TABLE "modules_equipment_payment";

-- DropTable
DROP TABLE "modules_equipment_replacement";

-- DropTable
DROP TABLE "modules_equipment_settings";

-- DropTable
DROP TABLE "modules_equipment_transfer";

-- DropTable
DROP TABLE "modules_equipment_transfer_line";

-- DropTable
DROP TABLE "modules_gas_cylinder";

-- DropTable
DROP TABLE "modules_gas_refill";

-- DropTable
DROP TABLE "modules_gas_usage";

-- DropTable
DROP TABLE "modules_inventory";

-- DropTable
DROP TABLE "modules_inventory_batch";

-- DropTable
DROP TABLE "modules_inventory_damage";

-- DropTable
DROP TABLE "modules_inventory_kitchen_stock";

-- DropTable
DROP TABLE "modules_inventory_media";

-- DropTable
DROP TABLE "modules_inventory_settings";

-- DropTable
DROP TABLE "modules_inventory_sub_item";

-- DropTable
DROP TABLE "modules_inventory_sub_item_source";

-- DropTable
DROP TABLE "modules_inventory_supplier";

-- DropTable
DROP TABLE "modules_kitchen";

-- DropTable
DROP TABLE "modules_measurement_unit";

-- DropTable
DROP TABLE "modules_menu";

-- DropTable
DROP TABLE "modules_menu_channel_setting";

-- DropTable
DROP TABLE "modules_menu_cost_recipe";

-- DropTable
DROP TABLE "modules_menu_extra";

-- DropTable
DROP TABLE "modules_menu_extra_cost_recipe";

-- DropTable
DROP TABLE "modules_menu_media";

-- DropTable
DROP TABLE "modules_menu_modifier_group";

-- DropTable
DROP TABLE "modules_menu_modifier_group_option";

-- DropTable
DROP TABLE "modules_menu_modifier_group_option_cost_recipe";

-- DropTable
DROP TABLE "modules_menu_option_channel_price";

-- DropTable
DROP TABLE "modules_menu_portion_set";

-- DropTable
DROP TABLE "modules_menu_portion_set_member";

-- DropTable
DROP TABLE "modules_menu_portion_set_size";

-- DropTable
DROP TABLE "modules_payment_method";

-- DropTable
DROP TABLE "modules_prep_batch";

-- DropTable
DROP TABLE "modules_prep_batch_line";

-- DropTable
DROP TABLE "modules_prep_item";

-- DropTable
DROP TABLE "modules_prep_item_line";

-- DropTable
DROP TABLE "modules_print_branch_route";

-- DropTable
DROP TABLE "modules_print_bridge";

-- DropTable
DROP TABLE "modules_print_device_pairing";

-- DropTable
DROP TABLE "modules_print_job";

-- DropTable
DROP TABLE "modules_print_job_payload";

-- DropTable
DROP TABLE "modules_print_pairing_session";

-- DropTable
DROP TABLE "modules_promotion";

-- DropTable
DROP TABLE "modules_purchase_order";

-- DropTable
DROP TABLE "modules_purchase_order_line";

-- DropTable
DROP TABLE "modules_purchase_order_receipt";

-- DropTable
DROP TABLE "modules_purchase_order_receipt_line";

-- DropTable
DROP TABLE "modules_recipe";

-- DropTable
DROP TABLE "modules_recipe_line";

-- DropTable
DROP TABLE "modules_reservation";

-- DropTable
DROP TABLE "modules_reservation_media";

-- DropTable
DROP TABLE "modules_sale_order_discount";

-- DropTable
DROP TABLE "modules_sales_channel";

-- DropTable
DROP TABLE "modules_sales_channel_media";

-- DropTable
DROP TABLE "modules_service_call";

-- DropTable
DROP TABLE "modules_shift";

-- DropTable
DROP TABLE "modules_shift_template";

-- DropTable
DROP TABLE "modules_stock_movement";

-- DropTable
DROP TABLE "modules_stock_receipt";

-- DropTable
DROP TABLE "modules_stock_request";

-- DropTable
DROP TABLE "modules_stock_request_event";

-- DropTable
DROP TABLE "modules_stock_request_line";

-- DropTable
DROP TABLE "modules_stock_transfer";

-- DropTable
DROP TABLE "modules_stock_transfer_line";

-- DropTable
DROP TABLE "modules_table";

-- DropTable
DROP TABLE "modules_table_media";

-- DropTable
DROP TABLE "modules_table_session";

-- DropTable
DROP TABLE "modules_table_transfer";

-- DropTable
DROP TABLE "modules_time_clock_entry";

-- DropTable
DROP TABLE "modules_tip_config";

-- DropTable
DROP TABLE "modules_tip_preset";

-- DropTable
DROP TABLE "modules_work_location";

-- DropTable
DROP TABLE "order_tip";

-- DropTable
DROP TABLE "organization_subscription";

-- DropTable
DROP TABLE "outlet_bill_config";

-- DropTable
DROP TABLE "outlet_branch_bill_config";

-- DropTable
DROP TABLE "payment";

-- DropTable
DROP TABLE "plan";

-- DropTable
DROP TABLE "plan_feature";

-- DropTable
DROP TABLE "plan_limit";

-- DropTable
DROP TABLE "plan_module";

-- DropTable
DROP TABLE "platform_billing_profile";

-- DropTable
DROP TABLE "platform_etax_config";

-- DropTable
DROP TABLE "program";

-- DropTable
DROP TABLE "program_release";

-- DropTable
DROP TABLE "program_release_asset";

-- DropTable
DROP TABLE "province";

-- DropTable
DROP TABLE "queue_ticket_counter";

-- DropTable
DROP TABLE "retail_channel_price";

-- DropTable
DROP TABLE "retail_pack";

-- DropTable
DROP TABLE "retail_product";

-- DropTable
DROP TABLE "retail_product_media";

-- DropTable
DROP TABLE "retail_settings";

-- DropTable
DROP TABLE "retail_stock";

-- DropTable
DROP TABLE "retail_stock_document";

-- DropTable
DROP TABLE "retail_stock_document_line";

-- DropTable
DROP TABLE "retail_stock_lot";

-- DropTable
DROP TABLE "retail_stock_movement";

-- DropTable
DROP TABLE "retail_variant";

-- DropTable
DROP TABLE "return_transaction";

-- DropTable
DROP TABLE "return_transaction_line";

-- DropTable
DROP TABLE "sale_order";

-- DropTable
DROP TABLE "sale_order_line";

-- DropTable
DROP TABLE "sale_order_line_modules_menu";

-- DropTable
DROP TABLE "sale_order_line_retail_product";

-- DropTable
DROP TABLE "sale_order_payment";

-- DropTable
DROP TABLE "service_charge_application";

-- DropTable
DROP TABLE "service_charge_tier";

-- DropTable
DROP TABLE "stamp_card";

-- DropTable
DROP TABLE "stamp_card_program";

-- DropTable
DROP TABLE "store_credit_account";

-- DropTable
DROP TABLE "store_credit_ledger_entry";

-- DropTable
DROP TABLE "subscription_coupon";

-- DropTable
DROP TABLE "subscription_coupon_redemption";

-- DropTable
DROP TABLE "subscription_discount";

-- DropTable
DROP TABLE "subscription_event";

-- DropTable
DROP TABLE "subscription_module";

-- DropTable
DROP TABLE "supplier";

-- DropTable
DROP TABLE "supplier_currency";

-- DropTable
DROP TABLE "supplier_media";

-- DropTable
DROP TABLE "voucher";

-- DropEnum
DROP TYPE "ProgramAssetArch";

-- DropEnum
DROP TYPE "ProgramAssetKind";

-- DropEnum
DROP TYPE "ProgramPlatform";

-- DropEnum
DROP TYPE "ProgramReleaseChannel";

-- DropEnum
DROP TYPE "ProgramReleaseStatus";


-- Trigger function created by 20260928113556_equipment_core (its trigger, `modules_equipment_event_no_update`,
-- went away with the `modules_equipment_event` table above).
DROP FUNCTION IF EXISTS "modules_equipment_event_immutable"();
