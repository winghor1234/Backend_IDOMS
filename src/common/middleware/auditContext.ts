import type { RequestHandler } from 'express';
import { createAuditState, runWithAuditState } from '@/common/audit/audit-context';
import { flushAudit } from '@/common/audit/audit-recorder';

/**
 * Opens an audit buffer for the request and writes it once the response has been sent.
 *
 * `res.on('finish')` rather than a wrapped `res.json`: the buffer must be flushed for
 * every terminated request, including ones that end in the error handler, and `finish`
 * is the one event that covers all of them. It also fires *after* the bytes are out, so
 * the insert and the role-name lookup are genuinely off the caller's critical path.
 *
 * The state object is passed to the listener directly instead of being read back out of
 * AsyncLocalStorage. An EventEmitter callback runs in the context active at `emit` time,
 * not the one active when it was registered, so an ALS lookup here would always find an
 * empty buffer — and the audit trail would silently record nothing at all.
 */
export const auditContext: RequestHandler = (req, res, next) => {
  const startedAt = Date.now();
  const state = createAuditState(req);

  res.on('finish', () => {
    void flushAudit(state, res.statusCode, Date.now() - startedAt);
  });

  runWithAuditState(state, () => next());
};
