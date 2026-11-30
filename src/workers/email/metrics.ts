import { Counter, Gauge, Histogram, Registry, collectDefaultMetrics } from 'prom-client'

/**
 * Prometheus metrics for the notify workers.
 *
 * Modelled on nafri-backend's `src/common/middleware/metrics.ts` — own registry rather
 * than the global default, so a test importing this module cannot collide with another.
 *
 * These are not a nice-to-have here. Production runs `LOG_LEVEL: 'error'`, so every
 * `logger.info` line this worker writes is invisible; metrics are the only operational
 * signal that actually reaches anyone.
 *
 * ⚠ LABEL CARDINALITY: `template` is a closed set from the contract's discriminated union,
 * and `provider` is one of two. Never label with a recipient, a messageId or an error
 * message — that is how a metrics endpoint turns into an out-of-memory.
 */

export const registry = new Registry()

collectDefaultMetrics({ register: registry })

export const queueDepth = new Gauge({
    name: 'notify_queue_depth',
    help: 'Jobs waiting, delayed or active on a notify queue.',
    labelNames: ['queue', 'state'] as const,
    registers: [registry]
})

export const sendDuration = new Histogram({
    name: 'notify_send_duration_seconds',
    help: 'Time spent in the provider call, per channel.',
    labelNames: ['channel', 'provider'] as const,
    // Tuned for SMTP: a local relay answers in tens of milliseconds, a remote one with a
    // full TLS handshake in hundreds, and anything past 10s is a timeout in progress.
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [registry]
})

export const sendTotal = new Counter({
    name: 'notify_send_total',
    help: 'Send attempts by outcome. `outcome` is sent|failed_transient|failed_permanent.',
    labelNames: ['channel', 'template', 'outcome'] as const,
    registers: [registry]
})

export const duplicatesSuppressed = new Counter({
    name: 'notify_duplicates_suppressed_total',
    help: 'Jobs that found their dedupe key already set and skipped the provider entirely.',
    labelNames: ['channel'] as const,
    registers: [registry]
})

/** 0 closed, 1 half-open, 2 open — ordered so `max()` over replicas means "worst state". */
export const circuitState = new Gauge({
    name: 'notify_circuit_state',
    help: 'Circuit breaker state: 0 closed, 1 half-open, 2 open.',
    labelNames: ['channel'] as const,
    registers: [registry]
})

export const circuitOpened = new Counter({
    name: 'notify_circuit_opened_total',
    help: 'Times the breaker has opened. A rising count with a closed circuit means flapping.',
    labelNames: ['channel'] as const,
    registers: [registry]
})

/** 1 when the transport is usable. For WhatsApp this means the session is authenticated. */
export const providerReady = new Gauge({
    name: 'notify_provider_ready',
    help: 'Whether the underlying transport is currently usable.',
    labelNames: ['channel'] as const,
    registers: [registry]
})

export async function renderMetrics(): Promise<string> {
    return registry.metrics()
}
