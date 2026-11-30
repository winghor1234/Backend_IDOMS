/**
 * The audit recorder — the write half of System / Activity.
 *
 * A service records a change with one call:
 *
 *     recordAudit({
 *       action: AuditAction.UPDATE,
 *       entityType: AUDIT_ENTITY.PROJECT,
 *       entityId: currency.id,
 *       entityLabel: currency.name,
 *       before, after,
 *       summaryKey: 'audit.currency.rate_changed',
 *     });
 *
 * Everything else — who, from where, on what device, in which request — comes from the
 * ambient request context, so call sites describe the domain change and nothing more.
 */
export { AUDIT_ENTITY, entityRoute, type AuditEntity } from '@/common/audit/audit-entities';
export { diffRecords, isReversible, type DiffOptions } from '@/common/audit/audit-diff';
export { REDACTED, isSensitiveField, redactRecord, redactValue } from '@/common/audit/audit-redact';
export { flushAudit, recordAudit } from '@/common/audit/audit-recorder';
export { auditWriteRepository, AuditWriteRepository } from '@/common/audit/audit.repository';
export {
  createAuditState,
  getAuditState,
  runWithAuditState,
  takeAuditRows,
  type AuditState,
} from '@/common/audit/audit-context';
export type {
  AuditActorSnapshot,
  AuditRecordInput,
  FieldChange,
  PendingAuditRow,
} from '@/common/audit/audit.types';
