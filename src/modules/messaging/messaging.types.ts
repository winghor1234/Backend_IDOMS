import type { MessageCategory, MessageChannel, MessageSource, MessageStatus, ReminderEvent } from '@/generated/prisma/client';
import type { MessageTab } from '@/modules/messaging/messaging.rules';
import type { Paginated } from '@/common/utils/pagination';

export interface MessageView {
  id: bigint;
  code: string;
  category: MessageCategory;
  channel: MessageChannel;
  source: MessageSource;
  status: MessageStatus;
  company_id: bigint | null;
  obligation_id: bigint | null;
  recipient_name: string;
  contact_name: string | null;
  address: string;
  subject: string | null;
  body: string;
  ref: string | null;
  template: { id: bigint; name: string } | null;
  rule: { id: bigint; event: ReminderEvent; offset_days: number } | null;
  scheduled_at: string;
  sent_at: string | null;
  attempts: number;
  error_code: string | null;
  error: string | null;
  created_by: { id: bigint; name: string } | null;
  created_at: string;
}

export interface MessageAttemptView {
  id: bigint;
  ok: boolean;
  error_code: string | null;
  error: string | null;
  created_at: string;
}

export interface MessageDetail extends MessageView {
  attempts_log: MessageAttemptView[];
}

export interface MessageList extends Paginated<MessageView> {
  /** Per history tab, with the other filters applied. */
  counts: Record<'all' | MessageTab, number>;
}

export interface MessagingSummary {
  /** Last 30 days (by send time). */
  sent: number;
  success_rate: number | null;
  /** Right now. */
  pending: number;
  failed: number;
  scheduled: number;
  days: { date: string; sent: number; failed: number }[];
  by_category: Record<MessageCategory, number>;
  by_channel: Record<MessageChannel, { total: number; sent: number; failed: number }>;
  upcoming: MessageView[];
  /** False = nothing was ever sent (the design's empty dashboard). */
  any: boolean;
}

export interface RecipientItem {
  company_id: bigint;
  name: string;
  contact_name: string | null;
  phone: string | null;
  email: string | null;
  /** The obligation the message is about (near due / overdue). */
  obligation: { id: bigint; code: string; due_date: string; balance: bigint } | null;
}

export interface RecipientPreview {
  /** Messages per channel = recipients. */
  total: number;
  items: RecipientItem[];
}

export interface TemplateView {
  id: bigint;
  code: string | null;
  name: string;
  category: MessageCategory;
  subject: string | null;
  body: string;
  channels: MessageChannel[];
  is_active: boolean;
  rules: number;
  updated_at: string;
}

export interface RuleView {
  id: bigint;
  event: ReminderEvent;
  offset_days: number;
  days: number;
  direction: 'BEFORE' | 'AFTER';
  channels: MessageChannel[];
  template: { id: bigint; name: string; is_active: boolean };
  is_active: boolean;
}
