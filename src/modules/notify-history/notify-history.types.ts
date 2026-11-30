import type { NotifyHistoryStatus } from '@/modules/notify-history/notify-history.schema';

/**
 * One row of the send history. Dates are ISO strings and ids decimal strings, matching
 * every other list in this API.
 *
 * There is deliberately no content here. The list is a metadata view; opening a message is
 * a separate, narrower request through `notify-history.redact.ts`.
 */
export interface NotifyHistoryItem {
  message_id: string;
  channel: string;
  type: string;
  status: NotifyHistoryStatus | string;
  recipient: string | null;
  recipient_count: number;
  sender: string | null;
  subject: string | null;
  organization_id: bigint | null;
  /** Resolved in a second query — `organization_id` has no Prisma relation on this table. */
  organization_name: string | null;
  user_id: bigint | null;
  user_email: string | null;
  request_id: string | null;
  locale: string;
  time_zone: string | null;
  attempts: number;
  last_error: string | null;
  last_error_permanent: boolean | null;
  provider: string | null;
  provider_message_id: string | null;
  duration_ms: number | null;
  /** Null once the 95-day sweep has purged the payload; the metadata outlives it. */
  payload_purged_at: string | null;
  available_at: string;
  published_at: string | null;
  sent_at: string | null;
  completed_at: string | null;
  created_at: string;
}

/** One reported delivery outcome. Append-only; survives a retry that resets the row. */
export interface NotifyAttemptView {
  attempt_no: number;
  outcome: string;
  provider: string | null;
  provider_message_id: string | null;
  duration_ms: number | null;
  error_code: string | null;
  error_message: string | null;
  error_permanent: boolean | null;
  created_at: string;
}

export interface NotifyHistoryDetail extends NotifyHistoryItem {
  attempts_timeline: NotifyAttemptView[];
}

/** The opened payload, after `redactPayload`. Never contains a `*Url`. */
export interface NotifyMessageContent {
  message_id: string;
  channel: string;
  type: string;
  /** Always true. Present so a client cannot mistake this for the raw payload. */
  redacted: true;
  fields: Record<string, unknown>;
  /** Field names that were withheld, e.g. `['resetUrl']`. */
  omitted: string[];
  /** True when the retention sweep has already removed the ciphertext. */
  payload_purged: boolean;
}

export interface NotifyHistoryStats {
  total: number;
  by_status: Record<string, number>;
  by_channel: Record<string, number>;
}
