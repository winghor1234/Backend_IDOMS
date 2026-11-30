import { Queue } from 'bullmq'
import { env } from '@/config/env'
import { getRedis } from '@/infra/redis/client'
import { queueDepth } from './metrics'
import { DELIVERY_JOB_OPTIONS, QUEUES, type QueueName } from '@/infra/notify/contract/notify.contract'

/**
 * Queue handles, and the job options every producer in this process uses.
 *
 * Defaults come from the contract's `DELIVERY_JOB_OPTIONS` rather than being re-chosen here, so
 * every queue in this Redis behaves the same way under failure and ages out on the same
 * schedule. Deviating would mean two different mental models for one operator.
 */

const queues = new Map<QueueName, Queue>()

export function getQueue(name: QueueName): Queue | null {
    const connection = getRedis()
    if (!connection) return null

    const existing = queues.get(name)
    if (existing) return existing

    const queue = new Queue(name, {
        connection,
        defaultJobOptions: { ...DELIVERY_JOB_OPTIONS }
    })
    queues.set(name, queue)
    return queue
}

/** The lanes this worker consumes. The probe queue is deliberately NOT among them. */
export const EMAIL_LANES = [QUEUES.emailFast, QUEUES.emailBulk] as const

export function concurrencyFor(lane: QueueName): number {
    return lane === QUEUES.emailFast ? env.WORKER_CONCURRENCY : env.BULK_CONCURRENCY
}

/**
 * BullMQ's limiter is Redis-backed and therefore shared by every replica, so these are
 * slices of the PROVIDER's quota, not per-pod budgets. Adding pods does not raise the
 * ceiling — raising the SES quota does.
 */
export function limiterFor(lane: QueueName): { max: number; duration: number } {
    return {
        max: lane === QUEUES.emailFast ? env.FAST_RATE_MAX : env.BULK_RATE_MAX,
        duration: env.RATE_DURATION_MS
    }
}

/**
 * Refresh the depth gauges. Called on a timer rather than per-job: `getJobCounts` is a
 * multi-key read, and doing it on the hot path would make the metric the most expensive
 * thing in the send.
 */
export async function refreshQueueDepth(): Promise<void> {
    for (const name of [...EMAIL_LANES, QUEUES.results]) {
        const queue = getQueue(name)
        if (!queue) continue
        const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed')
        for (const [state, value] of Object.entries(counts)) {
            queueDepth.set({ queue: name, state }, value ?? 0)
        }
    }
}

export async function closeQueues(): Promise<void> {
    await Promise.all([...queues.values()].map((queue) => queue.close().catch(() => undefined)))
    queues.clear()
}
