import { env } from '@/config/env'
import { logger } from '@/config/logger'
import { getQueue } from './queues'
import { QUEUES, RESULT_JOB_OPTIONS, type NotificationResult } from '@/infra/notify/contract/notify.contract'

/**
 * The return lane: what happened to a message, sent back for the producer to record.
 *
 * A queue rather than an HTTP call to nafri-backend, for the same reason the forward path
 * is a queue — the backend may be down, redeploying, or the very thing that broke. Results
 * accumulate in Redis and are consumed whenever it returns.
 *
 * ⚠ PUBLISHING A RESULT MUST NEVER FAIL A JOB. The message has already been delivered by
 * the time this runs; throwing here would make BullMQ retry a send that already succeeded,
 * turning a reporting hiccup into a duplicate email. Every failure below is swallowed.
 */

export async function publishResult(result: NotificationResult): Promise<void> {
    if (!env.NOTIFY_RESULTS) return

    try {
        const queue = getQueue(QUEUES.results)
        if (!queue) return
        // The jobId IS the dedupe: a re-reported outcome collapses onto the same job rather
        // than making the backend process the same result twice. No prefix — BullMQ 6 rejects
        // a custom id containing ':', and the results queue is its own namespace anyway.
        //
        // The attempt number is part of it because a message now reports more than once: an
        // interim result per transient failure, then the final one. On `messageId` alone the
        // second report would collide with the first and be dropped, and the attempt history
        // would silently lose every retry it exists to show. `(messageId, attemptNo)` is the
        // same natural key `notification_attempt` is unique on, so the two agree by
        // construction. Falling back to the bare id keeps an older worker's single report
        // behaving exactly as it did.
        const jobId =
            result.attemptNo === undefined ? result.messageId : `${result.messageId}-${result.attemptNo}`
        await queue.add('result', result, { ...RESULT_JOB_OPTIONS, jobId })
    } catch (error) {
        logger.warn({
            err: error instanceof Error ? error.message : String(error),
            messageId: result.messageId,
            outcome: result.outcome
        }, 'notify: could not publish result')
    }
}
