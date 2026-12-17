import type { MessageChannel, ObligationStatus } from '@/generated/prisma/client';
import { laoHour } from '@/modules/messaging/messaging.rules';

/* ກຳນົດການເຕືອນ — which reminder a rule run makes today (pure). */

/** Obligations that still get reminders: the notice is out and money is owed. */
export const REMINDABLE: readonly ObligationStatus[] = ['NOTIFIED', 'COLLECTING', 'ESCALATED'];

/** Used when a business has no section 6 yet. */
export const DEFAULT_NOTIFY_DAYS = 30;
export const CUSTOMER_CHANNELS = ['SMS', 'EMAIL'] as const satisfies readonly MessageChannel[];

/** Rule runs start at 08:00 Lao time ("ທຸກມື້ເວລາ 08:00"). */
export const RUN_FROM_LAO_HOUR = 8;
export const isRunTime = (now: Date): boolean => laoHour(now) >= RUN_FROM_LAO_HOUR;

export interface RulePoint {
  offset_days: number;
  channels: MessageChannel[];
}

/**
 * The rule points for one business: lead times cut to its section-6 "ແຈ້ງເຕືອນລ່ວງໜ້າ"
 * (`notify_days = 15` drops a 30-day rule); points on or after the due day always stay.
 */
export function pointsFor<R extends RulePoint>(rules: readonly R[], notifyDays: number | undefined): R[] {
  const lead = notifyDays ?? DEFAULT_NOTIFY_DAYS;
  return rules.filter((r) => r.offset_days <= lead);
}

/** Whole days from `today` to `due` (negative when late). Both are UTC midnights. */
export function daysUntil(due: Date, today: Date): number {
  return Math.round((due.getTime() - today.getTime()) / 86_400_000);
}

/**
 * The rule that applies today: the LAST point already reached. A run that was down for a while
 * sends only the latest point instead of a burst of stale ones, and each point is sent once
 * (the message's dedupe key does the rest). Null = too early for any.
 */
export function currentPoint<R extends RulePoint>(daysToDue: number, rules: readonly R[]): R | null {
  const reached = rules.filter((r) => daysToDue <= r.offset_days);
  return reached.reduce<R | null>((best, r) => (!best || r.offset_days < best.offset_days ? r : best), null);
}

/** Section 6 channels, kept to SMS / email. None chosen = the rule decides. */
export function businessChannels(raw: unknown): MessageChannel[] {
  const list = Array.isArray(raw) ? raw.filter((c): c is MessageChannel => (CUSTOMER_CHANNELS as readonly unknown[]).includes(c)) : [];
  return list.length ? list : [...CUSTOMER_CHANNELS];
}

/** A rule channel is used only when the business allows it and the channel is switched on. */
export const channelsAt = (
  rule: readonly MessageChannel[],
  business: readonly MessageChannel[],
  enabled: readonly MessageChannel[],
): MessageChannel[] => rule.filter((c) => business.includes(c) && enabled.includes(c));
