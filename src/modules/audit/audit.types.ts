/** Response DTOs for the modules audit feature — mirror the Python `ModulesAuditItem` etc. */

export interface AuditUserItem {
  id: bigint;
  name: string | null;
  email: string | null;
}

export interface AuditItem {
  id: bigint;
  action: string;
  entity_type: string;
  entity_id: string | null;
  user: AuditUserItem | null;
  old_value: unknown;
  new_value: unknown;
  request_id: string | null;
  ip: string | null;
  created_at: string;
}

export interface AuditStats {
  total: number;
  last_24h: number;
  last_7d: number;
  actions: Record<string, number>;
  entity_types: Record<string, number>;
}
