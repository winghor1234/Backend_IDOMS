import { definePermissionCatalog, type PermissionSeed, type RoleSeed } from '@/access/catalog';

export type { PermissionSeed, RoleSeed };

const PLATFORM_CODES = [
  'platform.users.read',
  'platform.users.invite',
  'platform.users.manage',
  'platform.users.remove',
  'platform.users.barcode',
  'platform.organizations.manage',
  'platform.organization.delete',
  'platform.roles.read',
  'platform.roles.manage',
  'platform.branding.manage',
  'platform.audit.read',
  'platform.audit.export',
  'system.activity.read',
  'system.activity.export',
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
  'modules.restore',
  'modules.permanent_delete',
];

/** Obligation tracking (ລະບົບຕິດຕາມພັນທະ): `<module>.read` to look, the rest to act. */
export const INSPECTION_CODES = [
  'projects.read', // companies + projects (registration) — read
  'projects.manage', // register / edit / submit (ຝ່າຍຕິດຕາມພັນທະ)
  'obligations.read', // obligations (ລາຍການພັນທະ) — read
  'obligations.manage', // create / edit / submit / follow up (ຝ່າຍຕິດຕາມພັນທະ)
  'obligations.review', // REVIEWER step of a request (none in the built-in chains; custom roles / old requests)
  'obligations.approve', // APPROVER step of an obligation (ຫົວໜ້າ)
  'payments.read', // payments, receipts and the finance page — read
  'payments.record', // "ບັນທຶກການຊຳລະ" on an obligation (ຝ່າຍການເງິນ — another finance officer verifies)
  'payments.verify', // confirm a payment + receipt, or ask for evidence (ຝ່າຍການເງິນ)
  'certificates.read', // certificates (ໃບຢັ້ງຢືນ) — read
  'certificates.issue', // issue (valid at once) or revoke a certificate (ຫົວໜ້າ, ຝ່າຍການເງິນ)
  'reports.read', // ລາຍງານ — 7 reports, Excel / PDF exports (every role)
  'approvals.read', // the shared approval queue
  'geo.manage', // ພູມສາດ — add / edit / deactivate / delete areas (administrator; everyone reads)
  'branches.manage', // ສາຂາ — branches + branch heads (administrator; everyone reads the picker)
  'approvals.workflow.manage', // ຂັ້ນຕອນອະນຸມັດ — edit + publish approval workflows (administrator; everyone reads)
  'periods.manage', // ງວດ ແລະກຳນົດຊຳລະ — create / edit / publish / close period plans (administrator; everyone reads)
  'messaging.read', // ການແຈ້ງເຕືອນ (SMS / Email to businesses) — dashboard, history, templates, rules (every role)
  'messaging.send', // create / schedule / cancel / retry a notification, fix a recipient (ຝ່າຍຕິດຕາມພັນທະ)
  'messaging.manage', // templates, reminder rules and channel settings (administrator)
  'imports.run', // ນຳເຂົ້າ Excel — upload / check / confirm (ຕິດຕາມ, ການເງິນ, admin); each type also needs its own code
  'audits.read', // ກວດສອບ ແລະການປະຕິບັດຕາມ — overview, list, detail, criteria, history (every staff role)
  'audits.manage', // open / edit / assess / reopen an audit, evidence, close findings (ຜູ້ກວດສອບ, ຫົວໜ້າ)
  'audits.criteria', // the criteria library and verdict thresholds (administrator)
  'complaints.read', // ຄຳຮ້ອງທຸກ — overview, list, detail, report (every staff role but finance)
  'complaints.manage', // record / edit / receive / review / link / close; sees anonymous complainants (ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ)
  'complaints.assign', // assign an officer, reject (ຮັບຄຳຮ້ອງ, ຜູ້ກວດສອບ, ຫົວໜ້າ)
  'complaints.work', // investigate: start, entries, resolve — as the assigned officer (ຮັບຄຳຮ້ອງ, ຜູ້ກວດສອບ)
];

const CATALOG = definePermissionCatalog({
  platformCodes: [...PLATFORM_CODES, ...MODULES_CODES, ...INSPECTION_CODES],
  modules: [],
  moduleActions: [],
});

export const ALL_PERMISSIONS: PermissionSeed[] = CATALOG.permissions;
export const ALL_PERMISSION_CODES: string[] = CATALOG.codes;
export const isKnownPermissionCode = (code: string): boolean => CATALOG.has(code);

export const DANGER_ZONE_CODES = ['platform.organization.delete', 'platform.members.transfer_ownership'];

const MEMBER_GRANTS = [
  'platform.users.read',
  'platform.roles.read',
  'platform.notifications.preferences',
  // The personal notification inbox and its SSE stream (`/notifications/stream`). The service
  // scopes every row to (org, user), so this is the member's own inbox only.
  'platform.notifications.read',
];

/** A renamed system role: the seed finds the existing row by its old name and renames it (roles match by NAME). */
export const FORMER_ROLE_NAMES: Record<string, string[]> = { ຜູ້ກວດສອບ: ['ຝ່າຍກວດກາ'] };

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
    description: 'System administrator: users, roles, settings and every module. Cannot delete the organization or transfer ownership.',
    grants: ALL_PERMISSION_CODES.filter((c) => !DANGER_ZONE_CODES.includes(c)),
  },
  // The obligation-tracking roles: tracking, inspection (reviewer), head (approver), finance, executive.
  {
    id: 'role_tracking',
    name: 'ຝ່າຍຕິດຕາມພັນທະ',
    description: 'Tracking: registers projects and obligations, follows up and submits for approval.',
    grants: [
      ...MEMBER_GRANTS,
      'platform.files.upload',
      'projects.read',
      'projects.manage',
      'obligations.read',
      'obligations.manage',
      'payments.read',
      'certificates.read',
      'reports.read',
      'approvals.read',
      'messaging.read',
      'messaging.send',
      'imports.run',
      'audits.read',
      'complaints.read',
    ],
  },
  // ຜູ້ກວດສອບ (the design's auditor): site audits and complaint investigations. Approval requests are
  // checked and decided by ຫົວໜ້າ alone (user 2026-12-28 — the review step was removed).
  {
    id: 'role_inspection',
    name: 'ຜູ້ກວດສອບ',
    description: 'Auditor: opens and assesses audits, investigates complaints.',
    grants: [
      ...MEMBER_GRANTS,
      'platform.files.upload',
      'projects.read',
      'obligations.read',
      'certificates.read',
      'reports.read',
      'approvals.read',
      'messaging.read',
      'audits.read',
      'audits.manage',
      'complaints.read',
      'complaints.assign',
      'complaints.work',
    ],
  },
  {
    id: 'role_head',
    name: 'ຫົວໜ້າ (ຜູ້ອະນຸມັດ)',
    description: 'Head: approves obligations, escalations and objections; issues / revokes certificates (APPROVER step).',
    grants: [
      ...MEMBER_GRANTS,
      'platform.files.upload',
      'projects.read',
      'obligations.read',
      'obligations.approve',
      'payments.read',
      'certificates.read',
      'reports.read',
      'certificates.issue',
      'approvals.read',
      'messaging.read',
      'audits.read',
      'audits.manage',
      'complaints.read',
      'complaints.assign',
    ],
  },
  {
    id: 'role_finance',
    name: 'ຝ່າຍການເງິນ',
    description: 'Finance: records payments (with the slip); ANOTHER finance officer verifies them (receipt), which closes the obligation; issues certificates.',
    grants: [
      ...MEMBER_GRANTS,
      'platform.files.upload',
      'projects.read',
      'obligations.read',
      'payments.read',
      // Recording and verifying are both finance (user 2026-12-28); the verifier is never the recorder.
      'payments.record',
      'payments.verify',
      'certificates.read',
      'certificates.issue',
      'reports.read',
      'approvals.read',
      'messaging.read',
      'imports.run',
      'audits.read',
    ],
  },
  {
    id: 'role_executive',
    name: 'ຜູ້ບໍລິຫານ',
    description: 'Executive: read-only — the dashboard, projects, obligations and finance figures.',
    grants: [...MEMBER_GRANTS, 'projects.read', 'obligations.read', 'payments.read', 'certificates.read', 'reports.read', 'messaging.read', 'audits.read', 'complaints.read'],
  },
  // ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ (design `Cmp` persona "complaint"): records complaints and follows them through.
  {
    id: 'role_complaint',
    name: 'ເຈົ້າໜ້າທີ່ຮັບຄຳຮ້ອງ',
    description: 'Complaints desk: records, receives, assigns, investigates and closes complaints; may notify businesses.',
    grants: [
      ...MEMBER_GRANTS,
      'platform.files.upload',
      'projects.read',
      'audits.read',
      'messaging.read',
      'reports.read',
      'messaging.send',
      'complaints.read',
      'complaints.manage',
      'complaints.assign',
      'complaints.work',
    ],
  },
];
