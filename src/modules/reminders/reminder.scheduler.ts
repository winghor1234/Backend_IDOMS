import { logger } from '@/config/logger';
import { reminderService } from '@/modules/reminders/reminder.service';

/** ANALYSIS §12 `send-reminders`: every 15 minutes. */
const INTERVAL_MS = 15 * 60_000;
/** First pass shortly after boot, so a restart never waits a full interval. */
const FIRST_RUN_MS = 30_000;

/**
 * Run the obligation reminders on a timer. Every replica may run it: the service claims each
 * reminder with a unique row before sending, so nothing goes out twice. `unref` so the timers
 * never hold the process open during shutdown.
 */
export function startReminderScheduler(): NodeJS.Timeout {
  const tick = () => {
    reminderService.run().catch((err) => logger.error({ err }, 'obligation reminders failed'));
  };
  setTimeout(tick, FIRST_RUN_MS).unref();
  const timer = setInterval(tick, INTERVAL_MS);
  timer.unref();
  return timer;
}
