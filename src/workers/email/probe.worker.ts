import { Queue, Worker } from 'bullmq'
import { env } from '@/config/env'
import { logger } from '@/config/logger'
import { createWorkerRedis, getRedis } from '@/infra/redis/client'
import { getWorkerMailProvider } from './mail-provider'
import { probeQueueFor } from '@/infra/notify/contract/notify.contract'
import type { CircuitBreaker } from './circuit-breaker'

/**
 * The half-open probe.
 *
 * ⚠ THIS RUNS ON ITS OWN QUEUE, AND MUST KEEP DOING SO. The breaker recovers by calling
 * `queue.pause()` on the email lanes. A probe job sitting on one of those lanes would be
 * paused along with everything else — the circuit would open once and never close again,
 * which is a worse failure than having no breaker at all.
 *
 * A BullMQ repeatable job rather than a `setInterval`, so exactly one probe runs across all
 * replicas. That singleton property is also what lets the breaker skip locking around its
 * HALF_OPEN transition: there is only ever one prober.
 */

const JOB_NAME = 'probe'
const SCHEDULER_ID = 'circuit-probe'
/** This channel's OWN probe queue — see the warning on QUEUES in the contract. */
const PROBE_QUEUE = probeQueueFor('EMAIL')

/**
 * Ask the transport whether it is healthy, WITHOUT sending anything.
 *
 * `transporter.verify()` does EHLO + STARTTLS + AUTH and stops there — the same handshake
 * `src/scripts/smtp-doctor.ts` uses for its "[4/5] SMTP handshake" stage. A canary email
 * would work too, and would put a junk message in a real inbox every thirty seconds for the
 * length of an outage.
 *
 * The console provider has no remote to verify, so it is always healthy — correct, and it
 * keeps dev from tripping a breaker over a transport that cannot fail.
 */
export async function probeProvider(): Promise<void> {
    const provider = await getWorkerMailProvider()
    if (provider.driver !== 'smtp') return

    const verifiable = provider as unknown as {
        transporter?: { verify?: () => Promise<unknown> }
    }
    const verify = verifiable.transporter?.verify
    if (typeof verify !== 'function') {
        // The provider changed shape. Failing the probe would wedge the circuit permanently
        // closed-to-open; treating it as healthy at worst reopens on the next real failure.
        logger.warn('probe: provider exposes no verify(), treating as healthy')
        return
    }
    await verify.call(verifiable.transporter)
}

export async function startProbeWorker(breaker: CircuitBreaker): Promise<{
    worker: Worker
    queue: Queue
}> {
    const connection = getRedis()
    const workerConnection = createWorkerRedis()
    if (!connection || !workerConnection) {
        throw new Error('REDIS_URL is not configured — cannot start the probe.')
    }

    const queue = new Queue(PROBE_QUEUE, { connection })

    // A job SCHEDULER, not a repeatable `add` — BullMQ 6 replaced the old `repeat` option
    // with this. The fixed scheduler id is what makes boot idempotent: every replica
    // upserts the same one, and Redis ends up holding exactly one prober.
    await queue.upsertJobScheduler(
        SCHEDULER_ID,
        { every: env.PROBE_INTERVAL_MS },
        { name: JOB_NAME, opts: { removeOnComplete: true, removeOnFail: { count: 20 } } }
    )

    const worker = new Worker(
        PROBE_QUEUE,
        async () => {
            // `tick` is a no-op unless the circuit is open and its window has elapsed, so
            // this runs every interval and costs nothing while everything is healthy.
            await breaker.tick(probeProvider)
        },
        { connection: workerConnection, concurrency: 1 }
    )

    worker.on('error', (err) => logger.error({ err: err.message }, 'probe: worker error'))

    logger.info({ everyMs: env.PROBE_INTERVAL_MS }, 'notify: probe started')
    return { worker, queue }
}
