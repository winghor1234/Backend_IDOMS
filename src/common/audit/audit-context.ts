import { AsyncLocalStorage } from 'node:async_hooks';
import type { Request } from 'express';
import type { PendingAuditRow } from '@/common/audit/audit.types';
import { type RequestMeta, requestMeta } from '@/common/utils/request-meta';


export interface AuditState {
  req: Request;
  rows: PendingAuditRow[];
  /** Computed once per request by `getRequestMetaCached`, never at creation time. */
  meta?: RequestMeta;
}

const als = new AsyncLocalStorage<AuditState>();

export function createAuditState(req: Request): AuditState {
  return { req, rows: [] };
}


export function getRequestMetaCached(state: AuditState): RequestMeta | null {
  if (state.meta) return state.meta;
  try {
    state.meta = requestMeta(state.req);
    return state.meta;
  } catch {
    // A row with no device context beats no row at all: this runs inside `recordAudit`,
    // whose outer catch would otherwise drop the change from the history entirely.
    return null;
  }
}


export function runWithAuditState<T>(state: AuditState, fn: () => T): T {
  return als.run(state, fn);
}


export function getAuditState(): AuditState | undefined {
  return als.getStore();
}

/** Hand over the buffered rows and empty the buffer, so a double flush writes nothing twice. */
export function takeAuditRows(state: AuditState): PendingAuditRow[] {
  if (state.rows.length === 0) return [];
  const rows = state.rows;
  state.rows = [];
  return rows;
}
