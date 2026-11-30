/** Stored ABAC policy shape returned by the policies feature. */
export interface PolicyView {
  id: bigint;
  organization_id: bigint;
  role_id: bigint | null;
  effect: 'ALLOW' | 'DENY';
  action: string;
  subject: string;
  conditions: unknown | null;
  description: string | null;
  created_at: string;
  updated_at: string;
}
