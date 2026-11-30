import {
    closedCircuit,
    decideProbe,
    onFailure,
    onProbeStart,
    onSuccess,
    shouldFlow,
    stateToMetric,
    type CircuitConfig
} from './circuit'

const config: CircuitConfig = { threshold: 3, openMs: 1_000, maxOpenMs: 8_000 }
const T0 = 1_700_000_000_000

function failTimes(count: number, now = T0) {
    let snapshot = closedCircuit(config)
    for (let i = 0; i < count; i += 1) snapshot = onFailure(snapshot, now, config)
    return snapshot
}

describe('closing over failures', () => {
    it('stays closed below the threshold, and keeps the queue flowing', () => {
        const snapshot = failTimes(2)
        expect(snapshot.state).toBe('CLOSED')
        expect(snapshot.failures).toBe(2)
        expect(shouldFlow(snapshot)).toBe(true)
    })

    it('opens exactly at the threshold', () => {
        const snapshot = failTimes(3)
        expect(snapshot.state).toBe('OPEN')
        expect(snapshot.openUntil).toBe(T0 + 1_000)
        expect(shouldFlow(snapshot)).toBe(false)
    })

    it('resets the count on any success before the threshold', () => {
        const recovered = onSuccess(failTimes(2), config)
        expect(recovered.failures).toBe(0)
        expect(onFailure(recovered, T0, config).failures).toBe(1)
    })
})

describe('recovery', () => {
    it('waits until the window elapses, then probes', () => {
        const open = failTimes(3)
        expect(decideProbe(open, T0 + 999)).toBe('wait')
        expect(decideProbe(open, T0 + 1_000)).toBe('probe')
    })

    it('does nothing at all while closed', () => {
        expect(decideProbe(closedCircuit(config), T0)).toBe('idle')
    })

    it('half-opens only once the window has elapsed', () => {
        const open = failTimes(3)
        expect(onProbeStart(open, T0 + 500).state).toBe('OPEN')
        expect(onProbeStart(open, T0 + 1_000).state).toBe('HALF_OPEN')
    })

    it('keeps the lanes SHUT while half-open, so only the probe tests the provider', () => {
        // Regression: this was `state !== 'OPEN'`, which resumed both lanes on entering
        // HALF_OPEN and let the whole backlog flood a provider that was still down.
        const half = onProbeStart(failTimes(3), T0 + 1_000)
        expect(half.state).toBe('HALF_OPEN')
        expect(shouldFlow(half)).toBe(false)
    })

    it('a successful probe closes the circuit and resets the backoff', () => {
        const half = onProbeStart(failTimes(3), T0 + 1_000)
        const closed = onSuccess(half, config)
        expect(closed.state).toBe('CLOSED')
        expect(closed.failures).toBe(0)
        expect(closed.openMs).toBe(config.openMs)
        expect(shouldFlow(closed)).toBe(true)
    })

    it('a failed probe reopens with a doubled window', () => {
        const half = onProbeStart(failTimes(3), T0 + 1_000)
        const reopened = onFailure(half, T0 + 1_000, config)
        expect(reopened.state).toBe('OPEN')
        expect(reopened.openMs).toBe(2_000)
        expect(reopened.openUntil).toBe(T0 + 3_000)
    })

    it('caps the backoff so a long outage still probes regularly', () => {
        let snapshot = failTimes(3)
        for (let i = 0; i < 10; i += 1) {
            snapshot = onProbeStart(snapshot, snapshot.openUntil)
            snapshot = onFailure(snapshot, snapshot.openUntil, config)
        }
        expect(snapshot.openMs).toBe(config.maxOpenMs)
    })
})

describe('the invariant that makes it self-healing', () => {
    it('in-flight failures while OPEN never push recovery further away', () => {
        // A backlog draining into a dead provider must not be able to postpone the probe
        // indefinitely — that is how a breaker opens and never closes again.
        const open = failTimes(3)
        let snapshot = open
        for (let i = 0; i < 50; i += 1) snapshot = onFailure(snapshot, T0 + i, config)

        expect(snapshot.state).toBe('OPEN')
        expect(snapshot.openUntil).toBe(open.openUntil)
        expect(decideProbe(snapshot, open.openUntil)).toBe('probe')
    })

    it('an open circuit always becomes probeable eventually, whatever the history', () => {
        let snapshot = failTimes(3)
        for (let i = 0; i < 20; i += 1) {
            snapshot = onProbeStart(snapshot, snapshot.openUntil)
            snapshot = onFailure(snapshot, snapshot.openUntil, config)
        }
        expect(decideProbe(snapshot, snapshot.openUntil)).toBe('probe')
        expect(onSuccess(onProbeStart(snapshot, snapshot.openUntil), config).state).toBe('CLOSED')
    })
})

describe('stateToMetric', () => {
    it('orders states so max() across replicas means the worst one', () => {
        expect(stateToMetric('CLOSED')).toBeLessThan(stateToMetric('HALF_OPEN'))
        expect(stateToMetric('HALF_OPEN')).toBeLessThan(stateToMetric('OPEN'))
    })
})
