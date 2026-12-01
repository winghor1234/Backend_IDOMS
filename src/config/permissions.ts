import { definePermissionCatalog, type PermissionSeed, type RoleSeed } from '@/access/catalog';

export type { PermissionSeed, RoleSeed };

// No generic CRUD modules are defined: the starter's real permissions are the explicit
// PLATFORM_CODES + MODULES_CODES lists below. The `{module}.{view,create,…}` machinery is kept
// as an extension point; nothing gates on it today.
export const MODULE_CODES = [] as const;
export type ModuleCode = (typeof MODULE_CODES)[number];

export const MODULE_ACTIONS = ['view', 'create', 'update', 'delete', 'manage', 'reports'] as const;
export type ModuleAction = (typeof MODULE_ACTIONS)[number];

const PLATFORM_CODES = [
  'platform.users.read',
  'platform.users.invite',
  'platform.users.manage',
  'platform.users.remove',
  // Change a staff member's BARCODE or regenerate their badge QR. Split out of
  // `platform.users.manage` because a barcode is a scan key — the credential a badge scanner
  // keys off — so a wrong one silently re-points a scan to the wrong person. Everything else
  // about a member (role, branches, staff title/note) stays on `platform.users.manage`. Enforced
  // on a CHANGE, not on the field's presence (see `users.barcode-guard.ts`), so a role without
  // this code can still edit every other staff field through the same form.
  'platform.users.barcode',
  'platform.organizations.manage',
  'platform.organization.delete',
  'platform.roles.read',
  'platform.roles.manage',
  'platform.policies.read',
  'platform.policies.manage',
  'platform.branding.manage',
  'platform.audit.read',
  'platform.audit.export',
  // System / Activity — the org-wide change history. Org-level rather than a module
  // entitlement: "who changed this" is not a feature a plan should be able to switch off, and
  // the answer has to exist even for an org that buys nothing else.
  'system.activity.read',
  'system.activity.export',
  // Undoing a recorded change re-applies it through the owning service, so it is a
  // WRITE on whatever it touches — kept separate from read for exactly that reason.
  'system.activity.restore',
  'platform.files.upload',
  'platform.notifications.read',
  'platform.notifications.preferences',
  'platform.api_keys.read',
  'platform.api_keys.manage',
  'platform.webhooks.read',
  'platform.webhooks.manage',
  'platform.webhooks.test',
  'platform.webhooks.replay',
  'platform.members.transfer_ownership',
  'platform.mfa.enforce',
  'platform.mfa.reset',
  'platform.sessions.read_all',
  'platform.sessions.revoke_others',
  'platform.reports.read',
  'platform.reports.export',
];

export const MODULES_CODES = [
  'modules.audit',
  // Trash umbrella capabilities, checked IN ADDITION to the code that owns the trashed
  // resource: `restore` may undo a delete, `permanent_delete` may destroy the row for good.
  'modules.restore',
  'modules.permanent_delete',
];

/**
 * Obligation-tracking domain (ລະບົບຕິດຕາມພັນທະ). Approval steps are gated by `*.review`
 * (REVIEWER step) and `*.approve` (APPROVER step); the same person may never decide two steps
 * of one request, nor a request they submitted (enforced in the approvals service).
 */
export const INSPECTION_CODES = [
  'projects.read', // companies + projects (registration) — read
  'projects.manage', // register / edit / submit (ຝ່າຍຕິດຕາມພັນທະ)
  'projects.review', // REVIEWER step of a registration (ຝ່າຍກວດກາ)
  'projects.approve', // APPROVER step of a registration (ຝ່າຍກວດກາ)
  'obligations.read', // obligations (ລາຍການພັນທະ) — read
  'obligations.manage', // create / edit / submit / follow up (ຝ່າຍຕິດຕາມພັນທະ)
  'obligations.review', // REVIEWER step of an obligation (ຝ່າຍກວດກາ)
  'obligations.approve', // APPROVER step of an obligation (ຝ່າຍກວດກາ)
  'payments.read', // payments, receipts and the finance page — read
  'payments.record', // "ບັນທຶກການຊຳລະ" on an obligation (ຝ່າຍຕິດຕາມພັນທະ)
  'payments.verify', // confirm a payment + receipt, or ask for evidence (ຝ່າຍການເງິນ)
  'certificates.read', // certificates (ໃບຢັ້ງຢືນ) — read
  'certificates.issue', // prepare a certificate for a closed obligation (ຝ່າຍຕິດຕາມພັນທະ)
  'certificates.sign', // sign or revoke a certificate (ຫົວໜ້າ)
  'reports.read', // ລາຍງານ — collection by sector / province, Excel export (every role)
  'approvals.read', // the shared approval queue
];

const CATALOG = definePermissionCatalog({
  platformCodes: [...PLATFORM_CODES, ...MODULES_CODES, ...INSPECTION_CODES],
  modules: MODULE_CODES,
  moduleActions: MODULE_ACTIONS,
});

export const ALL_PERMISSIONS: PermissionSeed[] = CATALOG.permissions;
export const ALL_PERMISSION_CODES: string[] = CATALOG.codes;
export const isKnownPermissionCode = (code: string): boolean => CATALOG.has(code);

export const DANGER_ZONE_CODES = ['platform.organization.delete', 'platform.members.transfer_ownership'];

const MEMBER_GRANTS = [
  'platform.users.read',
  'platform.roles.read',
  'platform.policies.read',
  'platform.notifications.preferences',
  // The personal notification inbox and its SSE stream (`/notifications/stream`). The service
  // scopes every row to (org, user), so this is the member's own inbox only.
  'platform.notifications.read',
];

export const SYSTEM_ROLES: RoleSeed[] = [
  {
    id: 'role_owner',
    name: 'Owner',
    description: 'Full access to the organization and the danger zone.',
    grants: 'ALL',
  },
  {
    id: 'role_admin',
    name: 'Admin',
    description: 'Manage users, settings, and reports. Cannot transfer ownership.',
    grants: ALL_PERMISSION_CODES.filter((c) => !DANGER_ZONE_CODES.includes(c)),
  },
  {
    id: 'role_manager',
    name: 'Manager',
    description: 'All Admin powers for day-to-day operations. Cannot transfer ownership.',
    grants: ALL_PERMISSION_CODES.filter((c) => !DANGER_ZONE_CODES.includes(c)),
  },
  {
    id: 'role_member',
    name: 'Member',
    description: 'Read-only access to most areas. Good for analysts.',
    grants: MEMBER_GRANTS,
  },
  // The three departments of the Department of Environmental Inspection (answers 1.2 / 1.8).
  {
    id: 'role_tracking',
    name: 'ຝ່າຍຕິດຕາມພັນທະ',
    description: 'Tracking: registers projects and obligations, follows up and submits for approval.',
    grants: [
      ...MEMBER_GRANTS,
      'projects.read',
      'projects.manage',
      'obligations.read',
      'obligations.manage',
      'payments.read',
      'payments.record',
      'certificates.read',
      'reports.read',
      'certificates.issue',
      'approvals.read',
    ],
  },
  // Reviewer (step 2) and approver (step 3) are separate roles (ANALYSIS-v2 §2): the inspector
  // checks the data and may return it; only the head approves.
  {
    id: 'role_inspection',
    name: 'ຝ່າຍກວດກາ',
    description: 'Inspection: checks registrations, obligations and escalations (REVIEWER step); may return them.',
    grants: [
      ...MEMBER_GRANTS,
      'projects.read',
      'projects.review',
      'obligations.read',
      'obligations.review',
      'certificates.read',
      'reports.read',
      'approvals.read',
    ],
  },
  {
    id: 'role_head',
    name: 'ຫົວໜ້າ (ຜູ້ອະນຸມັດ)',
    description: 'Head: approves registrations, obligations and escalations (APPROVER step).',
    grants: [
      ...MEMBER_GRANTS,
      'projects.read',
      'projects.approve',
      'obligations.read',
      'obligations.approve',
      'payments.read',
      'certificates.read',
      'reports.read',
      'certificates.sign',
      'approvals.read',
    ],
  },
  {
    id: 'role_finance',
    name: 'ຝ່າຍການເງິນ',
    description: 'Finance: verifies payments (receipt) — which closes the obligation.',
    grants: [
      ...MEMBER_GRANTS,
      'projects.read',
      'obligations.read',
      'payments.read',
      'payments.verify',
      'certificates.read',
      'reports.read',
      'approvals.read',
    ],
  },
  {
    id: 'role_executive',
    name: 'ຜູ້ບໍລິຫານ',
    description: 'Executive: read-only — the dashboard, projects, obligations and finance figures.',
    grants: [...MEMBER_GRANTS, 'projects.read', 'obligations.read', 'payments.read', 'certificates.read', 'reports.read'],
  },
];
