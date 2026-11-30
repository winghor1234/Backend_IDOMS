/**
 * The circuit breaker's state machine, as pure functions.
 *
 * Split out from its Redis and BullMQ plumbing on purpose: the invariant that actually
 * matters ("does a long outage dead-letter everything, or does it wait?") should be
 * testable with no Redis, no queue and no provider.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHAT THIS IS FOR
 *
 *   Without a breaker, a 30-minute provider outage burns all 5 BullMQ attempts on every
 *   queued job IN PARALLEL and dead-letters the lot. You return to thousands of messages
 *   needing manual replay, and the retries themselves hammer a provider that is already
 *   unwell.
 *
 *   With one, the same outage pauses the queue. Messages wait, spend no attempts, and the
 *   backlog drains by itself when a probe succeeds. Cost: latency. Dead letters: zero.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN'

export interface CircuitSnapshot {
    state: CircuitState
    /** Consecutive provider-attributable failures. Reset by any success. */
    failures: number
    /** Epoch ms at which an OPEN circuit becomes eligible to probe. 0 when not open. */
    openUntil: number
    /** The current open window, doubled on each failed probe and capped. */
    openMs: number
}

export interface CircuitConfig {
    /** Consecutive failures before opening. */
    threshold: number
    /** The first open window. */
    openMs: number
    /** Ceiling on the doubling, so even a day-long outage still probes several times an hour. */
    maxOpenMs: number
}

export function closedCircuit(config: CircuitConfig): CircuitSnapshot {
    return { state: 'CLOSED', failures: 0, openUntil: 0, openMs: config.openMs }
}

/**
 * A failure the PROVIDER is responsible for — a timeout, a 5xx, a bad credential.
 *
 * ⚠ A rejected recipient must never reach this function. One typo'd address is not an
 * outage, and letting it count is how a single bad row stalls the queue for every tenant.
 * `email.worker.ts` makes that split using the existing `asMailRejection()`.
 */
export function onFailure(
    snapshot: CircuitSnapshot,
    now: number,
    config: CircuitConfig
): CircuitSnapshot {
    if (snapshot.state === 'HALF_OPEN') {
        // The probe went out and came back bleeding. Back off harder before the next one.
        const openMs = Math.min(snapshot.openMs * 2, config.maxOpenMs)
        return { state: 'OPEN', failures: snapshot.failures + 1, openUntil: now + openMs, openMs }
    }

    if (snapshot.state === 'OPEN') {
        // A job that was already in flight when we paused. Count it, but do NOT extend the
        // window — otherwise a big enough backlog pushes recovery out indefinitely, and the
        // circuit that exists to heal itself never gets the chance.
        return { ...snapshot, failures: snapshot.failures + 1 }
    }

    const failures = snapshot.failures + 1
    if (failures < config.threshold) return { ...snapshot, failures }
    return { state: 'OPEN', failures, openUntil: now + snapshot.openMs, openMs: snapshot.openMs }
}

/**
 * A provider acceptance. From HALF_OPEN this is the recovery signal — everything resets,
 * including the backoff window, so the next incident starts from the short window again.
 */
export function onSuccess(snapshot: CircuitSnapshot, config: CircuitConfig): CircuitSnapshot {
    if (snapshot.state === 'CLOSED' && snapshot.failures === 0) return snapshot
    return closedCircuit(config)
}

/**
 * What the probe should do right now. Pure, so "does an open circuit eventually probe?" is
 * a unit test rather than a thirty-minute manual wait.
 */
export type ProbeDecision = 'probe' | 'wait' | 'idle'

export function decideProbe(snapshot: CircuitSnapshot, now: number): ProbeDecision {
    if (snapshot.state === 'CLOSED') return 'idle'
    if (snapshot.state === 'HALF_OPEN') return 'probe'
    return now >= snapshot.openUntil ? 'probe' : 'wait'
}

/** Move an OPEN circuit whose window has elapsed into HALF_OPEN, so exactly one send is let through. */
export function onProbeStart(snapshot: CircuitSnapshot, now: number): CircuitSnapshot {
    if (snapshot.state !== 'OPEN' || now < snapshot.openUntil) return snapshot
    return { ...snapshot, state: 'HALF_OPEN' }
}

/**
 * Should the lanes be accepting work in this state? Drives pause/resume.
 *
 * ⚠ CLOSED ONLY — HALF_OPEN must keep the lanes paused.
 *
 * This looked like `state !== 'OPEN'` at first, and a drill caught it: entering HALF_OPEN
 * resumed both lanes, so instead of ONE probe testing the water the entire backlog flooded
 * a provider that was still down, burning every job's retry budget in the seconds before
 * the breaker could re-open. That is the exact failure the breaker exists to prevent, and
 * it was hidden behind an off-by-one-state.
 *
 * It is safe to keep the lanes shut here because the probe is out-of-band: it lives on its
 * own queue and calls the provider directly, so it needs no lane to be open. Nothing else
 * gets through until the circuit fully closes.
 */
export function shouldFlow(snapshot: CircuitSnapshot): boolean {
    return snapshot.state === 'CLOSED'
}

/** 0 closed, 1 half-open, 2 open — ordered so a `max()` across replicas reads as "worst". */
export function stateToMetric(state: CircuitState): number {
    switch (state) {
        case 'CLOSED':
            return 0
        case 'HALF_OPEN':
            return 1
        case 'OPEN':
            return 2
        default: {
            const exhaustive: never = state
            throw new Error(`Unknown circuit state: ${String(exhaustive)}`)
        }
    }
}
