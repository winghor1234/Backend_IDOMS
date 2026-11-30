import { logger } from '@/config/logger';
import { getSharedNow } from '@/infra/clock/clock-skew';
import { webauthnRepository } from '@/modules/auth/webauthn/webauthn.repository';

const SWEEP_INTERVAL_MS = 60_000;

/**
 * Delete lapsed WebAuthn challenges.
 *
 * `/auth/webauthn/login/options` is unauthenticated and writes a row per call, so without
 * this the table grows with every abandoned sign-in and every scripted probe. Expiry
 * already makes a stale row unusable — see `WebAuthnService.takeChallenge` — so this is
 * housekeeping, not a security control.
 *
 * A single conditional DELETE, so running it on every replica at once is safe and
 * correct; leader election would be more failure-prone than the duplicated work it
 * saves. The cutoff comes from the SHARED clock, not this pod's: a
 * node drifting fast would otherwise delete challenges that a correctly-timed replica had
 * just issued, and people would see sign-ins fail for no visible reason.
 */
export async function sweepWebAuthnChallenges(): Promise<void> {
  const { count } = await webauthnRepository.deleteExpiredChallenges(getSharedNow());
  if (count) logger.debug({ challenges: count }, 'webauthn sweeper');
}

/** Start the sweeper. `unref` so it never holds the process open during shutdown. */
export function startWebAuthnSweeper(): NodeJS.Timeout {
  const timer = setInterval(() => {
    sweepWebAuthnChallenges().catch((err) => logger.error({ err }, 'webauthn sweeper failed'));
  }, SWEEP_INTERVAL_MS);
  timer.unref();
  return timer;
}
