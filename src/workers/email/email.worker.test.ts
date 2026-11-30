import { classify } from './email.worker'
import { MailRejectedError } from '@/common/errors/AppError'
import { ContractError, SealError } from '@/infra/notify/contract/notify.contract'

/**
 * The three-way taxonomy is the load-bearing decision in the whole worker: it decides
 * whether a message is retried, dead-lettered, and whether the circuit breaker moves.
 * Getting the middle case wrong — a bad recipient counting as a provider outage — would
 * let one typo'd address stall the queue for every tenant.
 */

function smtpError(responseCode: number, message = 'smtp said no') {
    return Object.assign(new Error(message), { responseCode })
}

describe('transient failures', () => {
    it.each([
        ['ETIMEDOUT', { code: 'ETIMEDOUT' }],
        ['ECONNRESET', { code: 'ECONNRESET' }],
        ['ECONNREFUSED', { code: 'ECONNREFUSED' }],
        ['ESOCKET', { code: 'ESOCKET' }],
        ['EAI_AGAIN', { code: 'EAI_AGAIN' }]
    ])('treats a %s socket failure as retryable and provider-attributable', (_label, shape) => {
        const verdict = classify(Object.assign(new Error('socket'), shape))
        expect(verdict.kind).toBe('transient')
        expect(verdict.providerFault).toBe(true)
    })

    it('treats a provider 5xx as retryable', () => {
        const verdict = classify(Object.assign(new Error('boom'), { $metadata: { httpStatusCode: 503 } }))
        expect(verdict.kind).toBe('transient')
        expect(verdict.providerFault).toBe(true)
    })

    it('treats throttling as retryable', () => {
        const verdict = classify(Object.assign(new Error('slow down'), { name: 'ThrottlingException' }))
        expect(verdict.kind).toBe('transient')
    })
})

describe("the caller's fault", () => {
    it('never counts a rejected recipient toward the circuit', () => {
        // The distinction the breaker rests on. One bad address says nothing about SES, and
        // letting it open the circuit would stall the queue for everyone.
        const rejection = new MailRejectedError('The email provider rejected this message: no such user', {
            provider: 'smtp',
            reason: 'no such user',
            recipients: ['nope@example.com']
        })
        const verdict = classify(rejection)
        expect(verdict.kind).toBe('caller')
        expect(verdict.providerFault).toBe(false)
        expect(verdict.code).toBe('mail_rejected')
    })
})

describe('our fault', () => {
    it('treats a bad credential as permanent AND provider-attributable', () => {
        // A probe would detect this, and it fails every message — so it should open the
        // circuit rather than dead-letter the entire backlog one job at a time.
        const verdict = classify(smtpError(535, '535 5.7.8 Username and Password not accepted'))
        expect(verdict.kind).toBe('ours')
        expect(verdict.providerFault).toBe(true)
    })

    it('keeps a contract mismatch away from the circuit', () => {
        // A stale contract copy fails every message while transporter.verify() keeps
        // succeeding — counting it would produce a breaker that opens, probes healthy, and
        // closes again forever, hiding the real problem behind a flapping gauge.
        const verdict = classify(new ContractError('Contract version mismatch: message is v2'))
        expect(verdict.kind).toBe('ours')
        expect(verdict.providerFault).toBe(false)
    })

    it('keeps a wrong seal key away from the circuit, for the same reason', () => {
        const verdict = classify(new SealError('Could not open the sealed payload'))
        expect(verdict.kind).toBe('ours')
        expect(verdict.providerFault).toBe(false)
    })

    it('defaults an unrecognised error to permanent rather than retrying it forever', () => {
        // `isTransientError`'s own doctrine: retrying a permanent failure is worse than not
        // retrying at all, because all it buys is a longer wait for the same outcome.
        const verdict = classify(new Error('something nobody has seen before'))
        expect(verdict.kind).toBe('ours')
        expect(verdict.message).toBe('something nobody has seen before')
    })
})

describe('shape handling', () => {
    it('survives non-Error throws', () => {
        expect(classify('a string').kind).toBe('ours')
        expect(classify(null).kind).toBe('ours')
        expect(classify(undefined).message).toBe('undefined')
    })

    it('prefers a code over a name when both are present', () => {
        const verdict = classify(Object.assign(new Error('x'), { code: 'EPICK_ME', name: 'NotMe' }))
        expect(verdict.code).toBe('EPICK_ME')
    })
})

describe('retry vs dead-letter, stated once', () => {
    it('only transient verdicts should be retried', () => {
        const retryable = (e: unknown) => classify(e).kind === 'transient'
        expect(retryable(Object.assign(new Error('t'), { code: 'ETIMEDOUT' }))).toBe(true)
        expect(retryable(smtpError(550, 'no such mailbox'))).toBe(false)
        expect(retryable(new ContractError('bad'))).toBe(false)
    })
})
