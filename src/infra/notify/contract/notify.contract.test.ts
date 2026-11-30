import { randomBytes, randomUUID } from 'node:crypto'
import {
    CONTRACT_VERSION,
    ContractError,
    QUEUES,
    SealError,
    envelopeSchema,
    laneFor,
    probeQueueFor,
    openPayload,
    parseEnvelope,
    parseResult,
    readSealKey,
    seal,
    unseal,
    type NotificationEnvelope
} from '@/infra/notify/contract/notify.contract'

const key = randomBytes(32)
const otherKey = randomBytes(32)

function envelope(overrides: Partial<NotificationEnvelope> = {}): NotificationEnvelope {
    return {
        v: CONTRACT_VERSION,
        messageId: randomUUID(),
        requestId: 'req-1',
        channel: 'EMAIL',
        type: 'password-reset',
        occurredAt: new Date().toISOString(),
        organizationId: null,
        userId: '42',
        locale: 'lo',
        timeZone: 'Asia/Vientiane',
        sealed: seal(
            {
                type: 'password-reset',
                to: 'owner@example.com',
                resetUrl: 'https://app.example.com/reset-password?token=abc',
                expiresAt: new Date().toISOString()
            },
            key
        ),
        ...overrides
    }
}

describe('sealing', () => {
    it('round-trips a payload', () => {
        const payload = { type: 'text', to: '+8562012345678', text: 'ສະບາຍດີ' }
        expect(unseal(seal(payload, key), key)).toEqual(payload)
    })

    it('uses a fresh nonce every time, so identical payloads produce different ciphertext', () => {
        const payload = { type: 'email-change-verify', to: 'a@b.com', verifyUrl: 'https://x/y' }
        const a = seal(payload, key)
        const b = seal(payload, key)
        expect(a.iv).not.toEqual(b.iv)
        expect(a.data).not.toEqual(b.data)
    })

    it('refuses the wrong key rather than returning garbage', () => {
        expect(() => unseal(seal({ a: 1 }, key), otherKey)).toThrow(SealError)
    })

    it('detects tampering via the GCM auth tag', () => {
        const sealed = seal({ type: 'generic', subject: 'hi' }, key)
        const flipped = Buffer.from(sealed.data, 'base64')
        // biome-ignore lint: deliberate single-byte corruption
        flipped[0] = (flipped[0] ?? 0) ^ 0xff
        expect(() => unseal({ ...sealed, data: flipped.toString('base64') }, key)).toThrow(SealError)
    })

    it('rejects a key that is not 32 bytes, naming the fix', () => {
        expect(() => readSealKey(Buffer.from('too short').toString('base64'))).toThrow(/32 bytes/)
        expect(() => readSealKey(Buffer.from('too short').toString('base64'))).toThrow(/openssl rand/)
    })

    it('accepts a correctly sized base64 key', () => {
        expect(readSealKey(key.toString('base64'))).toEqual(key)
    })
})

describe('envelope parsing', () => {
    it('round-trips every field', () => {
        const original = envelope()
        expect(parseEnvelope(JSON.parse(JSON.stringify(original)))).toEqual(original)
    })

    it('rejects a future contract version with an actionable message, not a schema dump', () => {
        const future = { ...envelope(), v: 2 }
        expect(() => parseEnvelope(future)).toThrow(ContractError)
        expect(() => parseEnvelope(future)).toThrow(/version mismatch/)
        expect(() => parseEnvelope(future)).toThrow(/sync-notify-contract\.sh/)
    })

    it('rejects a missing version before it reaches the schema', () => {
        expect(() => parseEnvelope({ messageId: randomUUID() })).toThrow(/version mismatch/)
    })

    it('rejects null and primitives without throwing a TypeError', () => {
        expect(() => parseEnvelope(null)).toThrow(ContractError)
        expect(() => parseEnvelope('nope')).toThrow(ContractError)
    })

    it('names the offending field on a malformed envelope', () => {
        expect(() => parseEnvelope({ ...envelope(), messageId: 'not-a-uuid' })).toThrow(/messageId/)
    })

    it('requires a known locale', () => {
        expect(envelopeSchema.safeParse({ ...envelope(), locale: 'fr' }).success).toBe(false)
    })
})

describe('openPayload', () => {
    it('opens and validates the sealed payload', () => {
        const payload = openPayload(envelope(), key)
        expect(payload.type).toBe('password-reset')
        expect(payload).toMatchObject({ to: 'owner@example.com' })
    })

    it('refuses when the clear type disagrees with the sealed one', () => {
        // The clear `type` is what routing, metrics and the outbox browser trust, and it sits
        // outside the seal where database access could change it.
        const tampered = envelope({ type: 'invite' })
        expect(() => openPayload(tampered, key)).toThrow(/claims type "invite"/)
    })

    it('refuses a payload that does not match its channel schema', () => {
        const wrongChannel = envelope({ channel: 'WHATSAPP', type: 'password-reset' })
        expect(() => openPayload(wrongChannel, key)).toThrow(ContractError)
    })

    it('rejects an email payload missing a required field', () => {
        const bad = envelope({
            type: 'invite',
            sealed: seal({ type: 'invite', to: 'a@b.com', inviteUrl: 'https://x/y' }, key)
        })
        expect(() => openPayload(bad, key)).toThrow(/organizationName/)
    })

    it('defaults invoice attachments to an empty array', () => {
        const invoice = envelope({
            type: 'invoice',
            sealed: seal(
                {
                    type: 'invoice',
                    to: ['billing@example.com'],
                    invoiceUrl: 'https://app.example.com/platform/billing/9',
                    reference: 'INV-0009',
                    issuerName: 'NAFRI',
                    billedTo: 'Dok Champa',
                    amountDue: '₭53,500',
                    dueDate: null,
                    period: null,
                    isPaid: false
                },
                key
            )
        })
        const payload = openPayload(invoice, key)
        expect(payload).toMatchObject({ type: 'invoice', attachments: [] })
    })
})

describe('parseResult', () => {
    it('accepts a success report', () => {
        const result = parseResult({
            v: CONTRACT_VERSION,
            messageId: randomUUID(),
            channel: 'EMAIL',
            type: 'invite',
            outcome: 'SENT',
            provider: 'smtp',
            providerMessageId: '<abc@local>',
            durationMs: 240
        })
        expect(result.outcome).toBe('SENT')
    })

    it('accepts a failure report carrying its permanence', () => {
        const result = parseResult({
            v: CONTRACT_VERSION,
            messageId: randomUUID(),
            channel: 'EMAIL',
            type: 'invite',
            outcome: 'FAILED',
            error: { code: 'EAUTH', message: 'bad credentials', permanent: true }
        })
        expect(result.error?.permanent).toBe(true)
    })

    it('rejects an unknown outcome — there is deliberately no DELIVERED', () => {
        expect(() =>
            parseResult({
                v: CONTRACT_VERSION,
                messageId: randomUUID(),
                channel: 'EMAIL',
                type: 'invite',
                outcome: 'DELIVERED'
            })
        ).toThrow(ContractError)
    })
})

describe('laneFor', () => {
    it('puts anything a person is waiting on in the fast lane', () => {
        expect(laneFor('password-reset')).toBe(QUEUES.emailFast)
        expect(laneFor('email-change-verify')).toBe(QUEUES.emailFast)
        expect(laneFor('invite')).toBe(QUEUES.emailFast)
    })

    it('puts everything else in bulk', () => {
        expect(laneFor('invoice')).toBe(QUEUES.emailBulk)
        expect(laneFor('email-changed-notice')).toBe(QUEUES.emailBulk)
        expect(laneFor('generic')).toBe(QUEUES.emailBulk)
    })

    it('keeps the probe off a pausable queue', () => {
        // The breaker pauses the delivery queues; a probe sharing one could never un-pause it.
        const pausable = [QUEUES.emailFast, QUEUES.emailBulk, QUEUES.whatsapp]
        expect(pausable).not.toContain(QUEUES.probeEmail)
        expect(pausable).not.toContain(QUEUES.probeWhatsapp)
    })

    it('gives each channel its OWN probe queue', () => {
        // A BullMQ worker consumes every job on its queue and cannot filter by name, so a
        // shared probe queue means the email worker eats WhatsApp's recovery ticks — and the
        // WhatsApp circuit stays open forever. Same bug as a pausable probe, other direction.
        expect(probeQueueFor('EMAIL')).toBe(QUEUES.probeEmail)
        expect(probeQueueFor('WHATSAPP')).toBe(QUEUES.probeWhatsapp)
        expect(probeQueueFor('EMAIL')).not.toBe(probeQueueFor('WHATSAPP'))
    })
})
