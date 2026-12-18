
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
  // ການແຈ້ງເຕືອນ (design `Ntf`): templates, reminder rules and the manual sends of staff.
  MESSAGE_TEMPLATE: 'message_template',
  REMINDER_RULE: 'reminder_rule',
  OUTBOUND_MESSAGE: 'outbound_message',
  IMPORT_JOB: 'import_job',
  // ກວດສອບ (design `Aud`): a compliance audit of a business — opened, assessed, sent, reopened.
  AUDIT: 'audit',
  AUDIT_CRITERION: 'audit_criterion',
  COMPLAINT: 'complaint',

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
  [AUDIT_ENTITY.MESSAGE_TEMPLATE]: '/messaging/templates/:id',
  [AUDIT_ENTITY.REMINDER_RULE]: '/messaging/settings',
  [AUDIT_ENTITY.OUTBOUND_MESSAGE]: '/messaging/history/:id',
  [AUDIT_ENTITY.IMPORT_JOB]: '/imports/:id',
  [AUDIT_ENTITY.AUDIT]: '/audits/:id',
  [AUDIT_ENTITY.AUDIT_CRITERION]: '/audits/criteria',
  [AUDIT_ENTITY.COMPLAINT]: '/complaints/:id',
};

/** The portal path for a record, or null when this type has no page of its own. */
export function entityRoute(entityType: string, entityId: string | null): string | null {
  const template = ENTITY_ROUTES[entityType as AuditEntity];
  if (!template) return null;
  if (!template.includes(':id')) return entityId ? `${template}?id=${entityId}` : template;
  return entityId ? template.replace(':id', entityId) : null;
}
