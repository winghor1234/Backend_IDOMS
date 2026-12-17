import { logger } from '@/config/logger';
import { messageDispatcher } from '@/modules/messaging/message.dispatcher';
import { reminderGenerator } from '@/modules/messaging/reminder.generator';

/** The rule run queues reminders every 15 minutes (it starts at 08:00 Lao time and dedupes). */
const RULES_MS = 15 * 60_000;
/** The dispatcher sends what is due, scheduled ones included, every 30 seconds. */
const DISPATCH_MS = 30_000;
/** First rule run shortly after boot, so a restart never waits a full interval. */
const FIRST_RUN_MS = 30_000;

/** Every replica may run both: messages are deduped and claimed by compare-and-swap. `unref` = never hold shutdown. */
export function startMessagingScheduler(): void {
  const rules = () => reminderGenerator.run().catch((err) => logger.error({ err }, 'reminder rules failed'));
  const dispatch = () => messageDispatcher.run().catch((err) => logger.error({ err }, 'notification dispatch failed'));
  setTimeout(rules, FIRST_RUN_MS).unref();
  setInterval(rules, RULES_MS).unref();
  setInterval(dispatch, DISPATCH_MS).unref();
}
