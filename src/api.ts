import { Router } from 'express';
import { API_PREFIX } from '@/config/constants';
import { authRoutes } from '@/modules/auth/auth.routes';
import { meRoutes } from '@/modules/me/me.routes';
import { usersRoutes } from '@/modules/users/users.routes';
import { rolesRoutes } from '@/modules/roles/roles.routes';
import { organizationRoutes } from '@/modules/organizations/organization.routes';
import { filesRoutes } from '@/modules/files/files.routes';
import { systemRoutes } from '@/modules/system/system.routes';
import { countriesRoutes } from '@/modules/countries/countries.routes';
import { notificationsRoutes } from '@/modules/notifications/notifications.routes';
import { auditLogsRoutes } from '@/modules/audit-logs/audit-logs.routes';
import { auditRoutes } from '@/modules/audit/audit.routes';
import { trashRoutes } from '@/modules/trash/trash.routes';
import { platformAdminRoutes } from '@/modules/platform-admin/platform-admin.routes';
import { notifyHistoryRoutes } from '@/modules/notify-history/notify-history.routes';
import { approvalsRoutes } from '@/modules/approvals/approvals.routes';
import { workflowRoutes } from '@/modules/approval-workflows/workflow.routes';
import { companiesRoutes } from '@/modules/companies/companies.routes';
import { obligationsRoutes } from '@/modules/obligations/obligations.routes';
import { paymentsRoutes } from '@/modules/payments/payments.routes';
import { certificatesRoutes, publicCertificatesRoutes } from '@/modules/certificates/certificates.routes';
import { reportsRoutes } from '@/modules/reports/reports.routes';
import { auditsRoutes } from '@/modules/audits/audits.routes';
import { complaintsRoutes } from '@/modules/complaints/complaints.routes';
import { dashboardRoutes } from '@/modules/dashboard/dashboard.routes';
import { importsRoutes } from '@/modules/imports/imports.routes';
import { messagingRoutes } from '@/modules/messaging/messaging.routes';
import { projectsRoutes } from '@/modules/projects/projects.routes';
import { geoRoutes } from '@/modules/geo/geo.routes';
import { periodsRoutes } from '@/modules/periods/periods.routes';
import { extensionsRoutes } from '@/modules/extensions/extensions.routes';
import { branchRoutes } from '@/modules/branches/branch.routes';


export const API_CATEGORIES = [
  {
    id: 'identity',
    label: 'Identity & access',
    description: 'Signing in, the session bootstrap, and who is allowed to do what.',
  },
  {
    id: 'organization',
    label: 'Organization',
    description: 'The tenant record and the shared configuration every other module reads.',
  },
  {
    id: 'platform',
    label: 'Platform',
    description: 'Internal staff tooling and platform-wide operational history.',
  },
  {
    id: 'inspection',
    label: 'Obligation tracking',
    description: 'ລະບົບຕິດຕາມພັນທະ — companies, projects, obligations, approvals.',
  },
] as const;

export type ApiCategory = (typeof API_CATEGORIES)[number]['id'];

/** One mounted feature router, plus the metadata the service index renders. */
export interface ApiResource {
  path: string;
  category: ApiCategory;
  label: string;
  description: string;
  auth: boolean;
  router: Router;
}


export const API_RESOURCES: readonly ApiResource[] = [
  {
    path: '/auth',
    category: 'identity',
    label: 'Authentication',
    description: 'Register, log in, refresh, log out, reset a password, list sessions.',
    auth: false,
    router: authRoutes,
  },
  {
    path: '/me',
    category: 'identity',
    label: 'Current User',
    description:
      'Bootstrap payload for every frontend: profile, permissions.',
    auth: true,
    router: meRoutes,
  },
  {
    path: '/users',
    category: 'identity',
    label: 'Users',
    description: 'Organization staff accounts — invite, list, update, deactivate, import, export.',
    auth: true,
    router: usersRoutes,
  },
  {
    path: '/roles',
    category: 'identity',
    label: 'Roles',
    description: 'Roles and the permission catalog they are assembled from.',
    auth: true,
    router: rolesRoutes,
  },
  {
    path: '/organizations',
    category: 'organization',
    label: 'Organizations',
    description: 'The tenant record — profile, branding and locale.',
    auth: true,
    router: organizationRoutes,
  },
  {
    path: '/files',
    category: 'organization',
    label: 'Files',
    description: 'Binary uploads and download URLs for the configured storage driver.',
    auth: true,
    router: filesRoutes,
  },
  {
    path: '/system',
    category: 'organization',
    label: 'System',
    description: 'Browser-reachable version probe through the API proxy (root /healthz is infra).',
    auth: false,
    router: systemRoutes,
  },
  {
    path: '/countries',
    category: 'organization',
    label: 'Countries',
    description: 'Every country, grouped by continent and UN subregion, with a flag asset.',
    auth: true,
    router: countriesRoutes,
  },
  {
    path: '/notifications',
    category: 'organization',
    label: 'Notifications',
    description: 'In-app notification feed and read state.',
    auth: true,
    router: notificationsRoutes,
  },
  {
    path: '/audit-logs',
    category: 'identity',
    label: 'Audit Logs',
    description: 'Append-only record of privileged actions, filterable per org and branch.',
    auth: true,
    router: auditLogsRoutes,
  },
  {
    path: '/audit',
    category: 'identity',
    label: 'Audit Summary',
    description: 'Org audit list and stats. Returns empty results for now; use /audit-logs or /system/activity.',
    auth: true,
    router: auditRoutes,
  },
  {
    path: '/trash',
    category: 'organization',
    label: 'Trash',
    description: 'Soft-deleted records: list, restore or permanently delete, driven by a resource registry.',
    auth: true,
    router: trashRoutes,
  },
  {
    path: '/companies',
    category: 'inspection',
    label: 'Companies',
    description: 'ໜ່ວຍທຸລະກິດ: list, duplicate check by TIN/name, edit, primary contact.',
    auth: true,
    router: companiesRoutes,
  },
  {
    path: '/projects',
    category: 'inspection',
    label: 'Projects',
    description: 'Project registration: create/link company, sections 1–6, documents, submit, approve/return.',
    auth: true,
    router: projectsRoutes,
  },
  {
    path: '/obligations',
    category: 'inspection',
    label: 'Obligations',
    description: 'ລາຍການພັນທະ: list by stage, create from a project, edit, submit, approve/return, follow up.',
    auth: true,
    router: obligationsRoutes,
  },
  {
    path: '/payments',
    category: 'inspection',
    label: 'Payments',
    description: 'ການເງິນ: verify queue, receipts, KPIs; verify (receipt + close) or ask for evidence.',
    auth: true,
    router: paymentsRoutes,
  },
  {
    path: '/certificates',
    category: 'inspection',
    label: 'Certificates',
    description: 'ໃບຢັ້ງຢືນ: ready list, prepare for a closed obligation, sign, revoke.',
    auth: true,
    router: certificatesRoutes,
  },
  {
    path: '/reports',
    category: 'inspection',
    label: 'Reports',
    description: 'ລາຍງານ: 7 reports by year / quarter, place, sector and compliance; Excel exports kept 30 days.',
    auth: true,
    router: reportsRoutes,
  },
  {
    path: '/audits',
    category: 'inspection',
    label: 'Audits',
    description: 'ກວດສອບ ແລະການປະຕິບັດຕາມ: audits, assessment by criteria, findings, criteria library, 3-year history.',
    auth: true,
    router: auditsRoutes,
  },
  {
    path: '/complaints',
    category: 'inspection',
    label: 'Complaints',
    description: 'ຄຳຮ້ອງທຸກ: record, receive, assign, investigate, resolve / reject and close complaints; resolution report.',
    auth: true,
    router: complaintsRoutes,
  },
  {
    path: '/dashboard',
    category: 'inspection',
    label: 'Dashboard',
    description: 'ໜ້າຫຼັກ: the figures behind each role\'s KPIs and cards, and "my tasks" from every module.',
    auth: true,
    router: dashboardRoutes,
  },
  {
    path: '/messaging',
    category: 'inspection',
    label: 'Messaging',
    description: 'ການແຈ້ງເຕືອນ: SMS / Email to businesses — send log, manual sends, templates, reminder rules, channels.',
    auth: true,
    router: messagingRoutes,
  },
  {
    path: '/imports',
    category: 'inspection',
    label: 'Imports',
    description: 'ນຳເຂົ້າ Excel: businesses, report rounds and payments — upload, map, check, fix, confirm, history.',
    auth: true,
    router: importsRoutes,
  },
  {
    path: '/periods',
    category: 'inspection',
    label: 'Periods',
    description: 'ງວດ ແລະກຳນົດຊຳລະ: period plans, their cycles and the due-date calendars.',
    auth: true,
    router: periodsRoutes,
  },
  {
    path: '/extensions',
    category: 'inspection',
    label: 'Extension requests',
    description: 'ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ: requests to move an obligation\'s due date or pay it in parts.',
    auth: true,
    router: extensionsRoutes,
  },
  {
    path: '/public/certificates',
    category: 'inspection',
    label: 'Certificate check',
    description: 'Public: verify a certificate by the token in its QR code.',
    auth: false,
    router: publicCertificatesRoutes,
  },
  {
    path: '/geo',
    category: 'organization',
    label: 'Geography',
    description: 'ພູມສາດ: provinces, districts and villages — pickers for everyone, edits for the administrator.',
    auth: true,
    router: geoRoutes,
  },
  {
    path: '/branches',
    category: 'organization',
    label: 'Branches',
    description: 'ສາຂາ: the department offices and their heads — a picker for everyone, edits for the administrator.',
    auth: true,
    router: branchRoutes,
  },
  {
    path: '/approvals',
    category: 'inspection',
    label: 'Approvals',
    description: 'The shared approval queue (proposer → reviewer → approver).',
    auth: true,
    router: approvalsRoutes,
  },
  {
    path: '/approval-workflows',
    category: 'inspection',
    label: 'Approval workflows',
    description: 'ຂັ້ນຕອນອະນຸມັດ: versioned stages per request type — read by everyone, edited and published by the administrator.',
    auth: true,
    router: workflowRoutes,
  },
  // BEFORE '/platform', and the order is load-bearing: mounting is prefix matching, so with
  // platformAdminRoutes first every request here would walk into that router, re-run
  // authGuard + requirePlatformStaff, match nothing and only then fall through.
  {
    path: '/platform/notify/history',
    category: 'platform',
    label: 'Notification Send History',
    description: 'Delivery history for outbound email and WhatsApp — status, retries, content.',
    auth: true,
    router: notifyHistoryRoutes,
  },
  {
    path: '/platform',
    category: 'platform',
    label: 'Platform Admin',
    description: 'Internal staff console — organizations, members and platform metrics.',
    auth: true,
    router: platformAdminRoutes,
  },
];

/** One resource as published to clients — absolute path, no router handle. */
export interface PublishedResource {
  name: string;
  path: string;
  auth: boolean;
  category: ApiCategory;
  description: string;
}

/**
 * The catalog in wire shape. Shared by `GET /api/v1` and the service index at `GET /`
 * so the two can never describe the API differently.
 */
export function describeResources(): PublishedResource[] {
  return API_RESOURCES.map((r) => ({
    name: r.label,
    path: `${API_PREFIX}${r.path}`,
    auth: r.auth,
    category: r.category,
    description: r.description,
  }));
}

export const apiV1Router = Router();

/**
 * Index of the versioned API. The service index at `GET /` advertises `/api/v1` as a
 * link, so it has to resolve — without this it fell through to `notFoundHandler` and
 * the front door's most prominent link answered 404.
 */
apiV1Router.get('/', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ version: 'v1', base: API_PREFIX, resources: describeResources() });
});

for (const resource of API_RESOURCES) {
  apiV1Router.use(resource.path, resource.router);
}
