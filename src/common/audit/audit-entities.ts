
export const AUDIT_ENTITY = {
  // Platform core
  ORGANIZATION: 'organization',
  ORGANIZATION_MEMBER: 'organization_member',
  USER: 'user',
  ROLE: 'role',
  SESSION: 'session',
  SETTING: 'setting',
  API_KEY: 'api_key',

  // Obligation tracking (ລະບົບຕິດຕາມພັນທະ)
  COMPANY: 'company',
  PROJECT: 'project',
  OBLIGATION: 'obligation',
  PAYMENT: 'payment',
  CERTIFICATE: 'certificate',
  APPROVAL_REQUEST: 'approval_request',
  GEO_AREA: 'geo_area',
  BRANCH: 'branch',
  APPROVAL_WORKFLOW: 'approval_workflow',
  PERIOD_PLAN: 'period_plan',
  PAYMENT_PERIOD: 'payment_period',

  // One outbound email or WhatsApp message. Audited only for the platform console's Retry —
  // sending is machine-driven and far too voluminous to record, but a STAFFER deciding to
  // send something again is a human action against a recipient's mailbox, and "who re-sent
  // this message, and when" should have an answer. Platform-owned, so no ENTITY_ROUTES entry.
  NOTIFICATION_MESSAGE: 'notification_message',
} as const;

export type AuditEntity = (typeof AUDIT_ENTITY)[keyof typeof AUDIT_ENTITY];


const ENTITY_ROUTES: Partial<Record<AuditEntity, string>> = {
  // Singleton — the org is implied by the caller's token, so no `:id` segment.
  [AUDIT_ENTITY.ORGANIZATION]: '/platform/organization',
  [AUDIT_ENTITY.ROLE]: '/platform/roles/:id',
  [AUDIT_ENTITY.USER]: '/platform/users/:id',
  [AUDIT_ENTITY.COMPANY]: '/companies/:id',
  [AUDIT_ENTITY.PROJECT]: '/projects/:id',
  [AUDIT_ENTITY.OBLIGATION]: '/obligations/:id',
  [AUDIT_ENTITY.PAYMENT]: '/finance',
  [AUDIT_ENTITY.CERTIFICATE]: '/certificates/:id',
  [AUDIT_ENTITY.PAYMENT_PERIOD]: '/periods/:id',
};

/** The portal path for a record, or null when this type has no page of its own. */
export function entityRoute(entityType: string, entityId: string | null): string | null {
  const template = ENTITY_ROUTES[entityType as AuditEntity];
  if (!template) return null;
  if (!template.includes(':id')) return entityId ? `${template}?id=${entityId}` : template;
  return entityId ? template.replace(':id', entityId) : null;
}
