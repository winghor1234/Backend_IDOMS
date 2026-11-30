import { env } from '@/config/env';
import { readSealKey } from '@/infra/notify/contract/notify.contract';

/**
 * The one AES-256-GCM key this server shares, byte for byte, with both notify workers.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * IT SEALS TWO DIFFERENT THINGS, AND THAT IS DELIBERATE
 *
 *   1. Message payloads, so `notification_outbox` and Redis hold ciphertext and a database
 *      read grant is not an account-takeover primitive.
 *   2. `platform_notify_config.smtp_password_sealed`, so the SMTP credential is not sitting
 *      in plaintext in a table the platform console can read.
 *
 *   The obvious alternative for (2) is `@/common/utils/secret-box`, which needs no new
 *   config because it derives from `JWT_SECRET`. It cannot be used here: the process that
 *   must OPEN the SMTP password is hankha-whatsapp-send, which does not have `JWT_SECRET`
 *   and must never be given it. A shared secret is exactly what this problem needs, and
 *   NOTIFY_PAYLOAD_KEY is already required to be identical across all three processes.
 *
 *   (The email worker now runs from THIS image and so does hold `JWT_SECRET` — but the
 *   argument still stands on hankha-whatsapp-send alone, which cannot, and the two workers
 *   must be able to open the same column.)
 *
 *   The cost is a wider blast radius on one key. Judged acceptable: the worker holds the
 *   live SMTP password in memory regardless, and a second shared secret would be a third
 *   thing to keep in sync across three deployments — a larger operational risk than the
 *   one it removes.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

let sealKey: Buffer | null = null;

export function getSealKey(): Buffer {
  // Memoized rather than read per use: `readSealKey` base64-decodes and length-checks, and
  // the failure it guards is a startup problem, not a per-send one. `env.ts` already
  // refuses to boot with NOTIFY_QUEUE on and a bad key.
  sealKey ??= readSealKey(env.NOTIFY_PAYLOAD_KEY);
  return sealKey;
}

/** Test seam: drop the memoized key so the next call re-reads env. */
export function resetSealKey(): void {
  sealKey = null;
}
