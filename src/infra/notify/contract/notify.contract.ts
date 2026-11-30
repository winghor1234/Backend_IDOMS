// THE NOTIFY WIRE CONTRACT — this file is the SOURCE OF TRUTH.
//
// It was previously generated into this repo by apps/hankha-notify-contract/sync.sh. That
// repo is gone: the producer now owns the wire format, which is this file. Edit it here.
//
// One consumer still receives a generated copy — hankha-whatsapp-send — and it is written
// by scripts/sync-notify-contract.sh. After ANY change here, run that script and commit the
// result in both repos, or the worker will reject live messages with a contract-version
// error. `scripts/sync-notify-contract.sh --check` fails CI when the copy has drifted.
//
// Formatting note: this file keeps its original 4-space, semicolon-free style rather than
// the repo's prettier profile, so that a diff against the whatsapp-send copy stays empty.

import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto'
import { z } from 'zod'

/**
 * The wire contract between hankha-backend (producer) and the notify workers (consumers).
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS IS A COPIED FILE AND NOT AN IMPORT
 *
 *   business-sync has no workspace, no `packages/`, and no root package.json — every app
 *   under `apps/` is an independently-versioned git repo. Publishing a package to a
 *   registry for one type file would add a release step to every contract change.
 *
 *   So: this file is the source of truth, `scripts/sync-notify-contract.sh` copies it into hankha-whatsapp-send under
 *   `src/contracts/`, and `v` on the envelope is checked on receive. A consumer running an
 *   older copy fails loudly on the first message instead of silently mis-parsing one.
 * ─────────────────────────────────────────────────────────────────────────────────────
 *
 * THE PAYLOAD IS ENCRYPTED, NOT REFERENCED
 *
 *   A password-reset message body contains a live reset URL — an account-takeover token.
 *   The outbox row holding it lives in Postgres for 95 days, is included in every backup,
 *   and is readable by anyone operating `notify-console`.
 *
 *   The first design stored a token *reference* and resolved it to a URL at publish time.
 *   That breaks the durability guarantee this whole system exists for: when Redis is down
 *   the row sits PENDING, and the relay that picks it up later CANNOT re-derive the URL,
 *   because reset tokens are stored hashed. The one failure mode we most needed to survive
 *   would have been the one that lost password resets.
 *
 *   So the whole payload is SEALED instead (AES-256-GCM, `node:crypto`, no dependency).
 *   Postgres holds ciphertext, Redis holds ciphertext, and the plaintext exists only in the
 *   worker's memory at the moment it renders. Durability is untouched — the relay ships the
 *   sealed blob without ever needing to understand it — and a database read grant is no
 *   longer an account-takeover primitive.
 *
 *   Everything needed to ROUTE, METER or DISPLAY a message stays outside the seal
 *   (`channel`, `type`, `organizationId`, `locale`), so notify-console can show a useful
 *   outbox browser while never being able to read message content.
 */

export const CONTRACT_VERSION = 1 as const

/**
 * Every locale the mail templates render. Mirrors `UI_LOCALES` in the backend's
 * `@/common/locale`; `en` is the string catalogue that types all the others.
 */
export const NOTIFY_LOCALES = ['en', 'lo', 'th', 'zh', 'vi', 'ja', 'ko'] as const
export type NotifyLocale = (typeof NOTIFY_LOCALES)[number]

export const notifyLocaleSchema = z.enum(NOTIFY_LOCALES)

// ── sealing ──────────────────────────────────────────────────────────────────────────

export const sealedSchema = z.object({
    v: z.literal(1),
    /** 12-byte GCM nonce, base64. Fresh per seal — never reused with the same key. */
    iv: z.string().min(1),
    /** 16-byte GCM auth tag, base64. Its verification is what makes tampering detectable. */
    tag: z.string().min(1),
    /** The ciphertext, base64. */
    data: z.string().min(1)
})

export type Sealed = z.infer<typeof sealedSchema>

/** Thrown when a key is the wrong length, or a blob fails its authentication tag. */
export class SealError extends Error {
    override readonly name = 'SealError'
}

const KEY_BYTES = 32
const IV_BYTES = 12

/**
 * Read a 32-byte key from a base64 string.
 *
 * Deliberately strict about length: a short key is a configuration mistake that would
 * otherwise surface as an unrelated OpenSSL error on the first send, hours later.
 * Generate one with `openssl rand -base64 32`.
 */
export function readSealKey(base64Key: string): Buffer {
    const key = Buffer.from(base64Key, 'base64')
    if (key.length !== KEY_BYTES) {
        throw new SealError(
            `NOTIFY_PAYLOAD_KEY must decode to ${KEY_BYTES} bytes, got ${key.length}. ` +
                'Generate one with: openssl rand -base64 32'
        )
    }
    return key
}

export function seal(plaintext: unknown, key: Buffer): Sealed {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const data = Buffer.concat([cipher.update(JSON.stringify(plaintext), 'utf8'), cipher.final()])
    return {
        v: 1,
        iv: iv.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        data: data.toString('base64')
    }
}

/**
 * Open a sealed blob. Throws `SealError` on a wrong key or a tampered payload — never
 * returns partially-decrypted garbage, because GCM verifies the tag before `final()`
 * resolves.
 */
export function unseal(sealed: Sealed, key: Buffer): unknown {
    try {
        const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'base64'))
        decipher.setAuthTag(Buffer.from(sealed.tag, 'base64'))
        const plaintext = Buffer.concat([
            decipher.update(Buffer.from(sealed.data, 'base64')),
            decipher.final()
        ])
        return JSON.parse(plaintext.toString('utf8'))
    } catch (error) {
        throw new SealError(
            'Could not open the sealed payload — wrong NOTIFY_PAYLOAD_KEY, or the row was tampered with.',
            { cause: error }
        )
    }
}

/**
 * Constant-time key comparison, for the key-rotation check in the workers. Not on the hot
 * path; here so nothing has to reach for `===` on secret material.
 */
export function sameKey(a: Buffer, b: Buffer): boolean {
    return a.length === b.length && timingSafeEqual(a, b)
}

// ── attachments ──────────────────────────────────────────────────────────────────────

/**
 * A reference to bytes in object storage — NEVER the bytes themselves.
 *
 * A Puppeteer-rendered invoice PDF is measured in megabytes, and Redis runs
 * `maxmemory-policy noeviction` because BullMQ requires it. Putting attachment bytes in a
 * job payload is how a queue backlog turns into a Redis OOM, which under `noeviction`
 * means every subsequent enqueue fails.
 */
export const attachmentRefSchema = z.object({
    filename: z.string().min(1),
    contentType: z.string().min(1),
    /** Object key in R2/MinIO. The worker fetches it at send time. */
    storageKey: z.string().min(1)
})

export type AttachmentRef = z.infer<typeof attachmentRefSchema>

// ── payloads (the SEALED half) ───────────────────────────────────────────────────────

const recipient = z.string().min(3)

/**
 * A discriminated union, so adding an email type is one member here plus one template in
 * the worker — no producer changes, and an unhandled `type` is a compile error in the
 * worker's switch rather than a message that silently does nothing.
 */
export const emailPayloadSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('password-reset'),
        to: recipient,
        resetUrl: z.string().url(),
        expiresAt: z.string().min(1)
    }),
    z.object({
        type: z.literal('invite'),
        to: recipient,
        inviteUrl: z.string().url(),
        organizationName: z.string().min(1),
        invitedByName: z.string().nullish(),
        expiresAt: z.string().min(1),
        isOwner: z.boolean().optional()
    }),
    z.object({
        type: z.literal('email-change-verify'),
        to: recipient,
        verifyUrl: z.string().url()
    }),
    z.object({
        type: z.literal('email-changed-notice'),
        to: recipient,
        newEmail: recipient
    }),
    z.object({
        type: z.literal('invoice'),
        to: z.array(recipient).min(1),
        invoiceUrl: z.string().url(),
        reference: z.string().min(1),
        issuerName: z.string().min(1),
        billedTo: z.string().min(1),
        /** Already formatted by the producer, e.g. "₭53,500" — LAK has zero decimal places. */
        amountDue: z.string().min(1),
        dueDate: z.string().nullable(),
        period: z.string().nullable(),
        isPaid: z.boolean(),
        attachments: z.array(attachmentRefSchema).default([]),
        /**
         * Carried alongside the storage keys so invoice PDF rendering can move behind its
         * own low-concurrency queue later without a contract change. See the Chromium
         * semaphore in the backend's `chromium.renderer.ts` for why that day will come.
         */
        invoiceId: z.string().min(1).optional()
    }),
    z.object({
        type: z.literal('generic'),
        to: z.union([recipient, z.array(recipient).min(1)]),
        subject: z.string().min(1),
        html: z.string(),
        text: z.string()
    })
])

export type EmailPayload = z.infer<typeof emailPayloadSchema>
export type EmailPayloadType = EmailPayload['type']

/**
 * WhatsApp carries generic text and nothing else, on purpose.
 *
 * hankha-backend contains no WhatsApp code at all today — the product's WhatsApp is
 * client-side `wa.me` share links in the vendor portal. Inventing typed message shapes for
 * a producer that does not exist would bake a guess into a contract that is expensive to
 * change. Add types when a real caller does.
 */
export const whatsappPayloadSchema = z.discriminatedUnion('type', [
    z.object({
        type: z.literal('text'),
        /** Any reasonable format, e.g. "+856 20 1234 5678" — normalized by the worker. */
        to: z.string().min(5),
        text: z.string().min(1)
    })
])

export type WhatsAppPayload = z.infer<typeof whatsappPayloadSchema>

export const notifyPayloadSchema = z.union([emailPayloadSchema, whatsappPayloadSchema])
export type NotifyPayload = z.infer<typeof notifyPayloadSchema>

// ── envelope (the CLEAR half) ────────────────────────────────────────────────────────

export const NOTIFY_CHANNELS = ['EMAIL', 'WHATSAPP'] as const
export type NotifyChannel = (typeof NOTIFY_CHANNELS)[number]

export const envelopeSchema = z.object({
    v: z.literal(CONTRACT_VERSION),
    /**
     * One id doing three jobs, deliberately: the BullMQ `jobId` (so a replayed request
     * cannot stack a second delivery chain), the Redis dedupe key (so a worker that dies
     * after the provider accepted does not send twice), and the `UsageEvent.dedupe_key`
     * (so a retry does not write a second billable row). The same natural-key trick
     * `print.delivery.ts` uses when it reuses a print job's database id.
     */
    messageId: z.string().uuid(),
    /**
     * The originating HTTP request, from the backend's AsyncLocalStorage at publish time.
     *
     * Nothing in business-sync propagates a request id outbound today — it is echoed on
     * the response and then lost. This one field is what makes "trace this invite across
     * backend → queue → worker" possible at all, so it is worth the six bytes.
     */
    requestId: z.string().nullish(),
    channel: z.enum(NOTIFY_CHANNELS),
    /**
     * The template id, duplicated outside the seal.
     *
     * Redundant with `payload.type` on purpose: routing, metrics labels and the outbox
     * browser all need it, and none of them should have to hold the decryption key to get
     * it. The worker asserts the two agree after unsealing.
     */
    type: z.string().min(1),
    occurredAt: z.string().min(1),
    /**
     * bigint serialized as a string — JSON has no bigint, and Prisma ids here are bigint.
     * Null is meaningful: unattributed mail is deliberately NOT metered, because billing a
     * password reset to whichever org that person happens to belong to puts usage on an
     * org that did not cause it.
     */
    organizationId: z.string().nullish(),
    userId: z.string().nullish(),
    /** Resolved by the producer — resolution reads three Prisma tables, so it cannot happen worker-side. */
    locale: notifyLocaleSchema,
    timeZone: z.string().nullish(),
    sealed: sealedSchema
})

export type NotificationEnvelope = z.infer<typeof envelopeSchema>

// ── result (the return lane) ─────────────────────────────────────────────────────────

export const NOTIFY_OUTCOMES = ['SENT', 'FAILED'] as const
export type NotifyOutcome = (typeof NOTIFY_OUTCOMES)[number]

/**
 * What the worker reports back on `notify-results`.
 *
 * `SENT` means the provider ACCEPTED the message. It is not a delivery confirmation and
 * must never be reported as one — which is why the backend's `EMAIL_SUBTYPES` is
 * deliberately `['SENT','FAILED']` with no DELIVERED/BOUNCED. A queue gives us no new
 * delivery signal, so do not invent one here.
 */
export const notificationResultSchema = z.object({
    v: z.literal(CONTRACT_VERSION),
    messageId: z.string().uuid(),
    requestId: z.string().nullish(),
    channel: z.enum(NOTIFY_CHANNELS),
    type: z.string().min(1),
    outcome: z.enum(NOTIFY_OUTCOMES),
    organizationId: z.string().nullish(),
    provider: z.string().optional(),
    providerMessageId: z.string().optional(),
    /** Wall-clock milliseconds the provider call took. Feeds the latency histogram. */
    durationMs: z.number().int().nonnegative().optional(),
    /**
     * The RENDERED subject, so the send history can show what the reader actually saw.
     *
     * It has to come from here: the producer knows the template id and the variables, but
     * the subject line is composed worker-side out of the locale bundle, so it does not
     * exist yet at publish time for anything but `generic`. EMAIL only.
     */
    subject: z.string().optional(),
    /** The From the transport actually used — worker config, unknown to the producer. */
    sender: z.string().optional(),
    /**
     * 1-based attempt this result describes. Optional so an older worker, which reports
     * only the terminal outcome, still parses — the reader falls back to its own counter.
     */
    attemptNo: z.number().int().positive().optional(),
    /**
     * False marks an INTERIM report: one transient failure on the way to a retry.
     *
     * The reader must record it in the attempt history and change nothing else — not the
     * outbox status, not `completed_at`, not metering. Absent means final, which is what
     * every result meant before this field existed and what an older worker still sends.
     */
    final: z.boolean().optional(),
    error: z
        .object({
            code: z.string(),
            message: z.string(),
            /** False means BullMQ will retry; true means it went straight to the DLQ. */
            permanent: z.boolean()
        })
        .optional()
})

export type NotificationResult = z.infer<typeof notificationResultSchema>

// ── parsing ──────────────────────────────────────────────────────────────────────────

/** Raised when a message cannot be understood. Always permanent — retrying will not help. */
export class ContractError extends Error {
    override readonly name = 'ContractError'
}

function describe(error: z.ZodError): string {
    return error.issues
        .map((issue) => `${issue.path.join('.') || '<root>'}: ${issue.message}`)
        .join('; ')
}

/**
 * Parse an envelope off the queue.
 *
 * The version is checked FIRST and reported on its own, because "this worker is running an
 * older copy of the contract" and "this message is malformed" need completely different
 * responses from whoever is paged, and a bare list of Zod issues makes them look identical.
 */
export function parseEnvelope(raw: unknown): NotificationEnvelope {
    const version = (raw as { v?: unknown } | null)?.v
    if (version !== CONTRACT_VERSION) {
        throw new ContractError(
            `Contract version mismatch: message is v${String(version)}, this consumer speaks ` +
                `v${CONTRACT_VERSION}. Re-run hankha-backend/scripts/sync-notify-contract.sh and redeploy.`
        )
    }
    const result = envelopeSchema.safeParse(raw)
    if (!result.success) throw new ContractError(`Malformed envelope — ${describe(result.error)}`)
    return result.data
}

export function parseResult(raw: unknown): NotificationResult {
    const result = notificationResultSchema.safeParse(raw)
    if (!result.success) throw new ContractError(`Malformed result — ${describe(result.error)}`)
    return result.data
}

/**
 * Open an envelope's payload and check it against the schema for its channel.
 *
 * The `type` cross-check matters: `envelope.type` is what routing, metrics and the outbox
 * browser trust, and it sits outside the seal where anything with database access could
 * change it. If the two ever disagree, the message is not what it claims to be.
 */
export function openPayload(envelope: NotificationEnvelope, key: Buffer): NotifyPayload {
    const plaintext = unseal(envelope.sealed, key)
    const schema = envelope.channel === 'EMAIL' ? emailPayloadSchema : whatsappPayloadSchema
    const result = schema.safeParse(plaintext)
    if (!result.success) {
        throw new ContractError(
            `Sealed payload does not match the ${envelope.channel} schema — ${describe(result.error)}`
        )
    }
    if (result.data.type !== envelope.type) {
        throw new ContractError(
            `Envelope claims type "${envelope.type}" but the sealed payload is "${result.data.type}".`
        )
    }
    return result.data
}

// ── queue names ──────────────────────────────────────────────────────────────────────

/**
 * Hyphenated to match the existing `print-delivery` queue, prefixed so nothing collides
 * with it in the same Redis.
 *
 * Email is split into two lanes rather than using BullMQ's numeric `priority`: priority
 * reorders what is WAITING but cannot preempt the rate limiter, so a saturated limiter
 * still delays a password reset behind bulk already in flight. Two lanes with separate
 * limiter budgets actually keep the fast lane fast.
 *
 * PROBE IS ITS OWN QUEUE, AND MUST STAY THAT WAY. The circuit breaker works by calling
 * `queue.pause()`. A probe job living on a pausable queue would be paused along with it —
 * that is how you build a breaker that opens and never closes again.
 *
 * ⚠ AND IT IS PER-CHANNEL, for a second and separate reason. A BullMQ worker consumes EVERY
 * job on the queue it is attached to; it cannot filter by job name. With one shared
 * `notify-probe`, the email worker and the WhatsApp worker would compete for each other's
 * probe ticks — the email worker consuming a tick and running it against the EMAIL breaker,
 * while the WhatsApp circuit that scheduled it stays open, unprobed, and eventually forever.
 * Same failure as putting the probe on a pausable queue, arrived at from the other direction.
 * Use {@link probeQueueFor}, never a bare shared name.
 */
export const QUEUES = {
    emailFast: 'notify-email-fast',
    emailBulk: 'notify-email-bulk',
    whatsapp: 'notify-whatsapp',
    results: 'notify-results',
    probeEmail: 'notify-probe-email',
    probeWhatsapp: 'notify-probe-whatsapp'
} as const

export type QueueName = (typeof QUEUES)[keyof typeof QUEUES]

/** The probe queue a channel owns. See the warning on {@link QUEUES}. */
export function probeQueueFor(channel: NotifyChannel): QueueName {
    return channel === 'WHATSAPP' ? QUEUES.probeWhatsapp : QUEUES.probeEmail
}

/**
 * The job options EVERY producer must use when publishing a delivery job.
 *
 * These live in the contract, not in each repo, because a producer that forgets them gets
 * BullMQ's default of a single attempt — and then the first `ECONNREFUSED` dead-letters the
 * message instead of retrying it. A drill caught exactly that: a test publisher built its
 * own `Queue` without defaults, and a provider outage that should have cost nothing
 * produced eleven dead letters in eight seconds.
 *
 * The retry budget here and the circuit breaker do different jobs and both are needed:
 * these five attempts cover the isolated blip that clears in seconds, the breaker covers
 * the sustained outage where retrying at all is pointless.
 *
 * Values match hankha-backend's `print.delivery.ts` so the two queues in the same Redis age
 * out on the same schedule — one mental model for whoever is on call, not two.
 *
 * Typed structurally rather than as BullMQ's `JobsOptions`: this file is copied into repos
 * that may not depend on bullmq, and the contract should never drag a runtime dependency
 * along with it.
 */
export const DELIVERY_JOB_OPTIONS = {
    /** Attempts INCLUDING the first. */
    attempts: 5,
    backoff: { type: 'exponential' as const, delay: 5_000 },
    removeOnComplete: { age: 3_600, count: 1_000 },
    /** Failed jobs ARE the dead-letter queue. A day is long enough to notice and replay. */
    removeOnFail: { age: 86_400 }
} as const

/**
 * Options for a result on the return lane.
 *
 * `attempts: 1` on purpose. A result is a small, replaceable fact: by the time it is
 * published the message has already been delivered, and the outbox row it updates is
 * reconciled by the backend's sweeper anyway. Retrying results would just make them compete
 * with real sends for the same Redis.
 */
export const RESULT_JOB_OPTIONS = {
    attempts: 1,
    removeOnComplete: true,
    removeOnFail: { age: 3_600 }
} as const

/**
 * Which lane an email type rides in.
 *
 * The burst this protects against is the user import: `POST /users/import` with
 * `send_invites` on runs strictly sequentially, one awaited provider round-trip per row,
 * up to 100 rows in a request. Its own schema docblock names the hazard — "this only
 * decides whether a hundred people are mailed at once".
 *
 * An invite is FAST despite being what the import sends in bulk: a single invite is a
 * person waiting on an email to get into the product, and that is worth more than keeping
 * the lane pure. The import's own 100-row burst is bounded and rate-limited either way.
 */
export function laneFor(type: EmailPayloadType): typeof QUEUES.emailFast | typeof QUEUES.emailBulk {
    switch (type) {
        case 'password-reset':
        case 'email-change-verify':
        case 'invite':
            return QUEUES.emailFast
        case 'email-changed-notice':
        case 'invoice':
        case 'generic':
            return QUEUES.emailBulk
        default: {
            // Exhaustiveness: adding a member to EmailPayload without choosing a lane is a
            // compile error here rather than a silent default.
            const exhaustive: never = type
            throw new ContractError(`No lane configured for email type: ${String(exhaustive)}`)
        }
    }
}