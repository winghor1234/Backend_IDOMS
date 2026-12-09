import type { Redis } from 'ioredis'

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
