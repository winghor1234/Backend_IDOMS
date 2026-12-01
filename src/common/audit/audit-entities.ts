/**
 * The registry of things that can appear in the change history.
 *
 * `entity_type` is a free-form column, which is exactly why this file exists: without a
 * fixed vocabulary the Activity filters fill up with `Role`, `role` and `roles` as three
 * separate options, and the per-record History drawer silently finds nothing because the
 * page that writes the row and the page that reads it disagree about the spelling.
 *
 * Values are snake_case singular, matching the table they describe.
 */
export const AUDIT_ENTITY = {
  // Platform core
  ORGANIZATION: 'organization',
  ORGANIZATION_MEMBER: 'organization_member',
  USER: 'user',
  ROLE: 'role',
  POLICY: 'policy',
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

  // One outbound email or WhatsApp message. Audited only for the platform console's Retry —
  // sending is machine-driven and far too voluminous to record, but a STAFFER deciding to
  // send something again is a human action against a recipient's mailbox, and "who re-sent
  // this message, and when" should have an answer. Platform-owned, so no ENTITY_ROUTES entry.
  NOTIFICATION_MESSAGE: 'notification_message',
} as const;

export type AuditEntity = (typeof AUDIT_ENTITY)[keyof typeof AUDIT_ENTITY];

/**
 * Where a record of this type lives in the admin portal, as a path template. The
 * Activity row's "Open record" link is built from this, which is the difference between
 * a history you read and a history you can act on.
 *
 * `:id` is substituted with `entity_id`. Types absent from the map simply have no link.
 */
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
};

/** The portal path for a record, or null when this type has no page of its own. */
export function entityRoute(entityType: string, entityId: string | null): string | null {
  const template = ENTITY_ROUTES[entityType as AuditEntity];
  if (!template) return null;
  if (!template.includes(':id')) return entityId ? `${template}?id=${entityId}` : template;
  return entityId ? template.replace(':id', entityId) : null;
}
