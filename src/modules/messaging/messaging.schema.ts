import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { zIdCsv } from '@/common/validation/id-list';
import { DATE_FILTERS, MESSAGE_TABS, SENDER_ID_RE, SMS_WINDOWS } from '@/modules/messaging/messaging.rules';

export const CATEGORIES = ['OBLIGATION', 'ASSESSMENT', 'REPORT'] as const;
export const CHANNELS = ['SMS', 'EMAIL'] as const;
export const EVENTS = ['PAYMENT_DUE', 'LICENSE_EXPIRY'] as const;
/** "ຜູ້ຮັບ": near due (30 days), overdue, every business, or picked by hand. */
export const AUDIENCES = ['DUE_SOON', 'OVERDUE', 'ALL', 'PICK'] as const;

const text = (max: number) => z.string().trim().max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const channels = z.array(z.enum(CHANNELS)).min(1, 'Pick at least one channel').max(2);

export const idParam = z.object({ id: zId() });

// ─── Messages ────────────────────────────────────────────────────────────────

const messageFilters = {
  tab: z.enum(['all', ...MESSAGE_TABS]).default('all'),
  q: text(120).min(1).optional(),
  category: z.enum(CATEGORIES).optional(),
  channel: z.enum(CHANNELS).optional(),
  date: z.enum(DATE_FILTERS).optional(),
  obligation_id: zId().optional(),
};
export const listMessagesQuery = paginationQuery.extend(messageFilters);
export const exportMessagesQuery = z.object(messageFilters);

/** "ສົ່ງທັນທີ" = no `send_at`; "ຕັ້ງເວລາ" = Lao date + time, not in the past. */
const sendAt = z.object({ date, time }).nullable().default(null);

export const recipientsQuery = z.object({
  audience: z.enum(AUDIENCES),
  company_ids: zIdCsv().optional(),
  q: text(120).optional(),
});

export const createMessageSchema = z
  .object({
    category: z.enum(CATEGORIES),
    channels,
    template_id: zId().nullable().default(null),
    subject: text(200).default(''),
    body: text(1000).min(1, 'A message is required'),
    send_at: sendAt,
    audience: z.enum(AUDIENCES),
    company_ids: z.array(zId()).max(500).default([]),
  })
  .refine((m) => m.audience !== 'PICK' || m.company_ids.length > 0, { message: 'Pick at least one business', path: ['company_ids'] })
  .refine((m) => !m.channels.includes('EMAIL') || m.subject.length > 0, { message: 'An email subject is required', path: ['subject'] });

/** Edit a scheduled message: wording and time ("ສົ່ງທັນທີ" queues it now). */
export const editMessageSchema = z.object({
  subject: text(200).default(''),
  body: text(1000).min(1, 'A message is required'),
  send_at: sendAt,
});

export const retrySchema = z.object({ ids: z.array(zId()).min(1).max(500) });

export const fixRecipientSchema = z.object({
  address: text(320).min(1),
  /** "ບັນທຶກໃສ່ໂປຣໄຟລ໌ໜ່ວຍທຸລະກິດນຳ" */
  save_to_company: z.boolean().default(false),
});

// ─── Templates ───────────────────────────────────────────────────────────────

export const templateSchema = z.object({
  name: text(120).min(1, 'A name is required'),
  category: z.enum(CATEGORIES),
  subject: text(200).default(''),
  body: text(1000).min(1, 'A message is required'),
  is_active: z.boolean().default(true),
});

export const testTemplateSchema = z.object({ channel: z.enum(CHANNELS), subject: text(200).default(''), body: text(1000).min(1) });

// ─── Rules ───────────────────────────────────────────────────────────────────

/** `days` + before / after → the stored signed offset. */
export const ruleSchema = z.object({
  event: z.enum(EVENTS),
  days: z.number().int().min(0).max(365),
  direction: z.enum(['BEFORE', 'AFTER']),
  channels,
  template_id: zId(),
  is_active: z.boolean().default(true),
});
export const ruleActiveSchema = z.object({ is_active: z.boolean() });
export const runRulesSchema = z.object({ obligation_id: zId().optional() });

// ─── Channel settings ────────────────────────────────────────────────────────

export const channelSettingsSchema = z.object({
  sms: z.object({
    enabled: z.boolean(),
    sender_id: z.string().trim().regex(SENDER_ID_RE, 'Up to 11 Latin letters or digits'),
    daily_limit: z.number().int().min(1).max(1_000_000),
    window: z.enum(SMS_WINDOWS),
  }),
  email: z.object({ enabled: z.boolean(), from_name: text(120).min(1) }),
});

export const testChannelSchema = z.object({ channel: z.enum(CHANNELS), to: text(320).min(1) });

export type ListMessagesQuery = z.infer<typeof listMessagesQuery>;
export type MessageFilters = z.infer<typeof exportMessagesQuery>;
export type RecipientsQuery = z.infer<typeof recipientsQuery>;
export type CreateMessageInput = z.infer<typeof createMessageSchema>;
export type EditMessageInput = z.infer<typeof editMessageSchema>;
export type FixRecipientInput = z.infer<typeof fixRecipientSchema>;
export type TemplateInput = z.infer<typeof templateSchema>;
export type TestTemplateInput = z.infer<typeof testTemplateSchema>;
export type RuleInput = z.infer<typeof ruleSchema>;
export type ChannelSettingsInput = z.infer<typeof channelSettingsSchema>;
export type TestChannelInput = z.infer<typeof testChannelSchema>;
