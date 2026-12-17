import type { MessageChannel } from '@/generated/prisma/client';
import { SMS_WINDOWS, type SmsWindow } from '@/modules/messaging/messaging.rules';

/* ຊ່ອງທາງການສົ່ງ — the settings an administrator edits (secrets stay in the server env). */

export interface SmsConfig {
  sender_id: string;
  daily_limit: number;
  window: SmsWindow;
}
export interface EmailConfig {
  from_name: string;
}

export const DEFAULT_SMS: SmsConfig = { sender_id: 'OTS-GOV', daily_limit: 2000, window: '08-17' };
export const DEFAULT_EMAIL: EmailConfig = { from_name: 'ລະບົບຕິດຕາມພັນທະ' };

const obj = (raw: unknown): Record<string, unknown> => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {});

/** The saved JSON, with defaults for anything missing or malformed. */
export function smsConfigOf(raw: unknown): SmsConfig {
  const c = obj(raw);
  return {
    sender_id: typeof c.sender_id === 'string' && c.sender_id ? c.sender_id : DEFAULT_SMS.sender_id,
    daily_limit: typeof c.daily_limit === 'number' && c.daily_limit > 0 ? c.daily_limit : DEFAULT_SMS.daily_limit,
    window: SMS_WINDOWS.includes(c.window as SmsWindow) ? (c.window as SmsWindow) : DEFAULT_SMS.window,
  };
}

export function emailConfigOf(raw: unknown): EmailConfig {
  const c = obj(raw);
  return { from_name: typeof c.from_name === 'string' && c.from_name ? c.from_name : DEFAULT_EMAIL.from_name };
}

/** Before anything is saved: email on; SMS on only when a gateway exists. */
export const defaultEnabled = (channel: MessageChannel, smsConfigured: boolean): boolean =>
  channel === 'EMAIL' || smsConfigured;

/** `"Name" <address>` for the From header. */
export const fromHeader = (name: string, address: string | undefined): string | undefined =>
  address ? `"${name.replace(/"/g, '')}" <${address.replace(/^.*<|>.*$/g, '')}>` : undefined;
