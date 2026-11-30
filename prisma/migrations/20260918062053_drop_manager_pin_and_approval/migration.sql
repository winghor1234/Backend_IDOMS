-- Manager PIN + Manager Approval removed. The till elevation layer (PIN → short-lived
-- `X-Manager-Authorization` token gating voids, discounts, refunds, deletes, trash
-- restore/purge and cash-handover approvals) and the POS lock screen / fast user switch
-- that shared the `manager_pin` credential are gone from every client and the API in the
-- same release.
--
-- Only the feature's OWN rows go: the two tables, its permission codes (`role_permission`
-- follows via ON DELETE CASCADE — system and custom roles alike), and the policy JSON it
-- kept in `setting`. Nothing else is touched: `audit_log` rows (entity_type 'manager_pin',
-- PIN login failures, approval summaries), `session` rows with login_method = 'PIN',
-- `modules_sale_order_discount.approved_by_user_id`, `return_transaction.approved_by_user_id`
-- and `modules_cash_handover.return_approved_*` all stay as historical data.
--
-- No foreign key references either table (scalar org/user ids only), so there is nothing
-- to drop first. The two DROP TABLE statements are what `migrate diff` produced; the DELETEs
-- below them were added by hand.

-- DropTable
DROP TABLE "manager_approval";

-- DropTable
DROP TABLE "manager_pin";

-- Feature-owned permission codes. The seed only ever upserts `permission`, so without this
-- the retired codes would linger in every role's matrix. `role_permission.permission_id`
-- is ON DELETE CASCADE. `modules.attendance.approve` (the attendance-correction workflow)
-- is NOT in this list and stays.
DELETE FROM "permission" WHERE "code" IN (
  'security.manager_pin.self',
  'security.manager_pin.admin',
  'security.manager_approval.policy.read',
  'security.manager_approval.policy.manage',
  'modules.orders.discount.approve',
  'modules.orders.void.approve',
  'modules.orders.refund.approve',
  'modules.orders.delete.approve',
  'modules.orders.cancel.approve',
  'modules.orders.line_void.approve',
  'modules.orders.price_override.approve',
  'modules.cash_float.approve',
  'modules.delete.approve',
  'modules.terminal.lock'
);

-- The approval policy lived in the generic `setting` table (ORG and BRANCH scope). No
-- deleted_at filter on purpose: soft-deleted policy rows are feature rows too.
DELETE FROM "setting" WHERE "key" = 'pos.manager_approval.policy';
