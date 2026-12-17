import type { MessageCategory, MessageChannel, MessageSource, Prisma } from '@/generated/prisma/client';
import {
  addressProblem,
  type ContactSource,
  type FillValues,
  fillTemplate,
  recipientOf,
} from '@/modules/messaging/messaging.rules';

export interface MessageDraft {
  organization_id: bigint;
  category: MessageCategory;
  channel: MessageChannel;
  source: MessageSource;
  company: ContactSource & { id: bigint };
  /** The template text (variables not yet filled). */
  subject: string | null;
  body: string;
  facts: Omit<FillValues, 'company' | 'contact'>;
  /** Null = send now. */
  scheduled_at: Date | null;
  obligation_id?: bigint | null;
  rule_id?: bigint | null;
  template_id?: bigint | null;
  created_by?: bigint | null;
  dedupe_key?: string | null;
}

const ADDRESS_ERROR = { NO_ADDRESS: 'No address for this channel', BAD_ADDRESS: 'Address is not valid' } as const;

/**
 * One row of the send log, filled for its recipient. A missing or broken address fails at once,
 * so it shows in the failed queue for a person to fix ("ແກ້ຜູ້ຮັບ") instead of silently vanishing.
 */
export function buildMessage(d: MessageDraft, code: string, now: Date): Prisma.OutboundMessageCreateManyInput {
  const { contact_name, address } = recipientOf(d.company, d.channel);
  const values: FillValues = { ...d.facts, company: d.company.name, contact: contact_name };
  const problem = addressProblem(d.channel, address);
  const later = d.scheduled_at && d.scheduled_at > now ? d.scheduled_at : null;
  return {
    organization_id: d.organization_id,
    code,
    category: d.category,
    channel: d.channel,
    source: d.source,
    company_id: d.company.id,
    obligation_id: d.obligation_id ?? null,
    rule_id: d.rule_id ?? null,
    template_id: d.template_id ?? null,
    recipient_name: d.company.name,
    contact_name,
    address,
    subject: d.channel === 'EMAIL' ? fillTemplate(d.subject ?? '', values) : null,
    body: fillTemplate(d.body, values),
    ref: d.facts.ref ?? null,
    status: problem ? 'FAILED' : later ? 'SCHEDULED' : 'QUEUED',
    scheduled_at: later ?? now,
    next_attempt_at: problem || later ? null : now,
    error_code: problem,
    error: problem ? ADDRESS_ERROR[problem] : null,
    created_by: d.created_by ?? null,
    updated_by: d.created_by ?? null,
    dedupe_key: d.dedupe_key ?? null,
  };
}
