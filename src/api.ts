import { Router } from 'express';
import { API_PREFIX } from '@/config/constants';
import { authRoutes } from '@/modules/auth/auth.routes';
import { meRoutes } from '@/modules/me/me.routes';
import { usersRoutes } from '@/modules/users/users.routes';
import { rolesRoutes } from '@/modules/roles/roles.routes';
import { policiesRoutes } from '@/modules/policies/policies.routes';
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
import { companiesRoutes } from '@/modules/companies/companies.routes';
import { obligationsRoutes } from '@/modules/obligations/obligations.routes';
import { paymentsRoutes } from '@/modules/payments/payments.routes';
import { certificatesRoutes, publicCertificatesRoutes } from '@/modules/certificates/certificates.routes';
import { reportsRoutes } from '@/modules/reports/reports.routes';
import { remindersRoutes } from '@/modules/reminders/reminders.routes';
import { projectsRoutes } from '@/modules/projects/projects.routes';

/**
 * Families the resources are grouped into for display. Ordered — the service index
 * renders them in this sequence, which is deliberately independent of the mount order
 * below (see `API_RESOURCES`): mounting is about which router wins a prefix match,
 * grouping is about how a newcomer reads the whole surface at a glance.
 */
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
  /** Path segment mounted under `API_PREFIX`. Leading slash, no trailing slash. */
  path: string;
  /** Which `API_CATEGORIES` family this resource is listed under. Display only. */
  category: ApiCategory;
  /** Human title for the landing page / JSON index. */
  label: string;
  /** One line describing what the resource is for. */
  description: string;
  /**
   * True when every route in the module sits behind a bearer token. False where the
   * module has publicly reachable routes, such as the sign-in flow and health probes.
   */
  auth: boolean;
  router: Router;
}

/**
 * The /api/v1 surface — the ONLY place that knows the URL layout. The router below is
 * built from this array and `GET /` renders the same array, so the published service
 * index can never drift from what is actually mounted.
 *
 * Adding a module = one entry here + the module folder.
 *
 * ORDER IS LOAD-BEARING: Express matches mounts in registration order, so entries must
 * stay in the sequence below. In particular do NOT sort this array by `category` to make
 * it match the rendered grouping — the index groups a copy at render time precisely so
 * this array never has to move.
 */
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
      'Bootstrap payload for every frontend: profile, permissions, policies.',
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
    path: '/policies',
    category: 'identity',
    label: 'Policies',
    description: 'Stored ABAC policies evaluated on every scoped request — deny always wins.',
    auth: true,
    router: policiesRoutes,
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
    description: 'ລາຍງານ: collection by sector / province, drill-down per group, Excel export.',
    auth: true,
    router: reportsRoutes,
  },
  {
    path: '/reminders',
    category: 'inspection',
    label: 'Reminders',
    description: 'ການແຈ້ງເຕືອນ: the reminder log of an obligation, and a manual check.',
    auth: true,
    router: remindersRoutes,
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
    path: '/approvals',
    category: 'inspection',
    label: 'Approvals',
    description: 'The shared approval queue (proposer → reviewer → approver).',
    auth: true,
    router: approvalsRoutes,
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
