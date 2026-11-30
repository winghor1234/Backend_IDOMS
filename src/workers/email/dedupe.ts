import type { Redis } from 'ioredis'

/**
 * Suppress the duplicate send that at-least-once delivery makes inevitable.
 *
 * THE FAILURE THIS EXISTS FOR: a worker hands a message to SMTP, the provider accepts it,
 * and the pod is OOM-killed before BullMQ records the completion. BullMQ's lock expires,
 * another worker picks the job up, and the customer gets the message twice. For a password
 * reset that is untidy; for an invite it is two live links to one seat and a support ticket.
 *
 * THE PROTOCOL, and why it is three calls rather than one:
 *
 *   claim()    SET <key> inflight NX EX 900   — before touching the provider
 *   confirm()  SET <key> sent        EX 86400 — after it accepted
 *   release()  DEL <key>                      — after a failure we intend to retry
 *
 * `release` on failure is the part that is easy to forget and fatal to omit: without it a
 * transient error would leave the key set, and BullMQ's retry five seconds later would find
 * it and silently skip a message that was never actually sent.
 *
 * The 15-minute in-flight TTL is the safety net for the case `release` cannot cover — a
 * process killed between the provider call and either follow-up. It comfortably spans
 * BullMQ's retry window (first backoff 5s, five attempts), so a crash cannot produce a
 * duplicate; and it expires on its own, so a crash cannot permanently block a message
 * either. That trade is the whole design: we would rather drop a message that was probably
 * delivered than send a bill twice.
 */

/** Long enough to cover the entire BullMQ retry chain, short enough to self-heal. */
const INFLIGHT_TTL_SECONDS = 900

/** How long a confirmed send is remembered. Matches BullMQ's `removeOnFail` horizon. */
const SENT_TTL_SECONDS = 86_400

function keyFor(messageId: string): string {
    return `notify:sent:${messageId}`
}

/**
 * Try to become the sender for this message. `false` means someone already is, or already
 * was — the caller must skip the provider entirely and report success.
 */
export async function claim(redis: Redis, messageId: string): Promise<boolean> {
    const result = await redis.set(keyFor(messageId), 'inflight', 'EX', INFLIGHT_TTL_SECONDS, 'NX')
    return result === 'OK'
}

/** Record that the provider accepted it, so a much later replay still skips. */
export async function confirm(redis: Redis, messageId: string): Promise<void> {
    await redis.set(keyFor(messageId), 'sent', 'EX', SENT_TTL_SECONDS)
}

/** Hand the claim back so a retry can take it. Call on every failure that will be retried. */
export async function release(redis: Redis, messageId: string): Promise<void> {
    await redis.del(keyFor(messageId))
}

/** For notify-console and tests: has this message already gone out? */
export async function status(
    redis: Redis,
    messageId: string
): Promise<'unknown' | 'inflight' | 'sent'> {
    const value = await redis.get(keyFor(messageId))
    if (value === 'sent') return 'sent'
    if (value === 'inflight') return 'inflight'
    return 'unknown'
}
