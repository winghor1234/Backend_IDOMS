import type { Redis } from 'ioredis'
import { logger } from '@/config/logger'
import { circuitOpened, circuitState as circuitStateGauge } from './metrics'
import {
    closedCircuit,
    decideProbe,
    onFailure,
    onProbeStart,
    onSuccess,
    shouldFlow,
    stateToMetric,
    type CircuitConfig,
    type CircuitSnapshot
} from './circuit'

/**
 * The circuit breaker's Redis storage and queue control. The decisions live in
 * `circuit.ts`; this file only persists them and pauses/resumes the lanes.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THE STATE IS IN REDIS AND NOT IN MEMORY
 *
 *   Every replica must reach the same verdict. Per-process state would mean pod A pausing
 *   while pod B keeps hammering the dead provider — which is not a circuit breaker, it is
 *   a circuit breaker-shaped log line.
 *
 *   `queue.pause()` is itself Redis-backed and therefore global, so one replica pausing
 *   stops all of them. That is the property this design is built on.
 *
 * ON CONCURRENCY, DELIBERATELY LOOSE
 *
 *   The failure counter uses HINCRBY, which is atomic. Everything else is read-modify-write
 *   with last-writer-wins, and that is fine: two replicas racing can open the circuit one
 *   failure early or late, and a success racing a failure can delay opening by one event.
 *   None of those change the outcome, and the alternative — a Lua script for a decision
 *   that is already a heuristic — buys correctness nobody can observe.
 *
 *   The one case that WOULD matter, more than one probe in flight at once, is prevented by
 *   construction rather than by locking: the probe is a single repeatable job on its own
 *   queue.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

export interface QueueControls {
    pause(): Promise<void>
    resume(): Promise<void>
}

function keyFor(channel: string): string {
    return `notify:cb:${channel}`
}

function readInt(raw: string | undefined, fallback: number): number {
    if (raw === undefined) return fallback
    const parsed = Number.parseInt(raw, 10)
    return Number.isNaN(parsed) ? fallback : parsed
}

function parseSnapshot(hash: Record<string, string>, config: CircuitConfig): CircuitSnapshot {
    const state = hash.state
    if (state !== 'OPEN' && state !== 'HALF_OPEN') return closedCircuit(config)
    return {
        state,
        failures: readInt(hash.failures, 0),
        openUntil: readInt(hash.openUntil, 0),
        openMs: readInt(hash.openMs, config.openMs)
    }
}

export class CircuitBreaker {
    private lastFlowing: boolean | null = null

    constructor(
        readonly channel: string,
        private readonly redis: Redis,
        private readonly config: CircuitConfig,
        private readonly controls: QueueControls
    ) {}

    async read(): Promise<CircuitSnapshot> {
        const hash = await this.redis.hgetall(keyFor(this.channel))
        return parseSnapshot(hash, this.config)
    }

    /**
     * Persist a snapshot and make the queue agree with it.
     *
     * Reconciling on EVERY write, not just on transitions, is what makes replicas converge:
     * pause/resume are idempotent, so a replica that missed a transition still lands in the
     * right place on its next event. It is also the only thing that recovers a queue left
     * paused by a pod that died mid-transition.
     */
    private async commit(snapshot: CircuitSnapshot): Promise<void> {
        await this.redis.hset(keyFor(this.channel), {
            state: snapshot.state,
            failures: String(snapshot.failures),
            openUntil: String(snapshot.openUntil),
            openMs: String(snapshot.openMs)
        })
        circuitStateGauge.set({ channel: this.channel }, stateToMetric(snapshot.state))

        const flowing = shouldFlow(snapshot)
        if (flowing === this.lastFlowing) return
        // `null` means this is the boot reconcile rather than a real transition — the queue
        // still has to be brought in line, but a healthy start should not read like a
        // recovery in the log.
        const isTransition = this.lastFlowing !== null
        this.lastFlowing = flowing

        if (flowing) {
            await this.controls.resume()
            if (isTransition) logger.warn({ channel: this.channel }, 'circuit: closed, queue resumed')
            else logger.info({ channel: this.channel }, 'circuit: closed')
        } else {
            await this.controls.pause()
            circuitOpened.inc({ channel: this.channel })
            logger.error({
                channel: this.channel,
                failures: snapshot.failures,
                retryInMs: snapshot.openUntil - Date.now()
            }, 'circuit: OPEN, queue paused')
        }
    }

    /** A provider acceptance. From HALF_OPEN, this is what ends an outage. */
    async recordSuccess(): Promise<void> {
        const snapshot = await this.read()
        const next = onSuccess(snapshot, this.config)
        if (next === snapshot) return
        await this.commit(next)
    }

    /**
     * A failure the provider is responsible for.
     *
     * ⚠ Callers MUST NOT route a rejected recipient here. See `circuit.ts`'s `onFailure`.
     */
    async recordFailure(): Promise<void> {
        const failures = await this.redis.hincrby(keyFor(this.channel), 'failures', 1)
        const snapshot = await this.read()
        await this.commit(onFailure({ ...snapshot, failures: failures - 1 }, Date.now(), this.config))
    }

    /**
     * Run one probe if the circuit is due for one.
     *
     * `probe` must be cheap and must not deliver anything — `transporter.verify()` does an
     * EHLO/STARTTLS/AUTH round trip and sends no message, which is exactly right. Sending a
     * canary email instead would mean every recovery attempt costs a real message to a real
     * inbox.
     */
    async tick(probe: () => Promise<void>): Promise<void> {
        const snapshot = await this.read()
        const decision = decideProbe(snapshot, Date.now())
        if (decision !== 'probe') return

        const halfOpen = onProbeStart(snapshot, Date.now())
        if (halfOpen !== snapshot) await this.commit(halfOpen)

        try {
            await probe()
            logger.info({ channel: this.channel }, 'circuit: probe succeeded')
            await this.commit(closedCircuit(this.config))
            await this.controls.resume()
            this.lastFlowing = true
        } catch (error) {
            const reopened = onFailure(await this.read(), Date.now(), this.config)
            logger.warn({
                channel: this.channel,
                err: error instanceof Error ? error.message : String(error),
                nextProbeInMs: reopened.openMs
            }, 'circuit: probe failed, staying open')
            await this.commit(reopened)
        }
    }

    /**
     * Bring the queue in line with whatever Redis says at startup.
     *
     * Without this, a pod that restarts while the circuit is open comes up with a resumed
     * queue and starts draining into a provider that is still down.
     */
    async reconcileOnBoot(): Promise<void> {
        const snapshot = await this.read()
        this.lastFlowing = null
        await this.commit(snapshot)
    }
}
