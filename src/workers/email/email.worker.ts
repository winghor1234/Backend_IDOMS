import { UnrecoverableError, Worker, type Job } from 'bullmq'
import type { Redis } from 'ioredis'
import { env } from '@/config/env'
import {
    defaultLocale,
    normalizeLocale,
    type MailLocale
} from '@/infra/mail/i18n'
import { logger } from '@/config/logger'
import { createWorkerRedis, getRedis } from '@/infra/redis/client'
import { duplicatesSuppressed, sendDuration, sendTotal } from './metrics'
import { MailRejectedError } from '@/common/errors/AppError'
import { isTransient } from '@/infra/mail/retry'
import {
    sendEmailChangedNotice,
    sendEmailChangeVerification,
    sendGeneric,
    sendPasswordReset,
    sendUserInvite
} from '@/infra/mail/mail.service'
import type { SendResult } from '@/infra/mail/mail.interface'
import {
    ContractError,
    SealError,
    openPayload,
    parseEnvelope,
    type EmailPayload,
    type NotificationEnvelope,
    type NotifyLocale,
    type QueueName
} from '@/infra/notify/contract/notify.contract'
import type { CircuitBreaker } from './circuit-breaker'
import * as dedupe from './dedupe'
import { publishResult } from './results.publisher'
import { concurrencyFor, limiterFor } from './queues'

/**
 * The email consumer.
 *
 * Everything above the provider boundary — templates, i18n, the service — is unchanged
 * from when this project was a library. This file is the queue half: it opens an envelope,
 * decides whether the message has already gone out, calls the same `sendX` function the
 * synchronous caller used to call, and turns the outcome into a retry, a dead letter, or a
 * result on the return lane.
 */

// ── error classification ─────────────────────────────────────────────────────────────

export type FaultKind =
    /** Worth another attempt — BullMQ retries. */
    | 'transient'
    /** The requester's mistake: a bad address, an unverified sender. Retrying cannot help. */
    | 'caller'
    /** Ours: a bad credential, a bad key, a bug. Retrying cannot help either. */
    | 'ours'

export interface Verdict {
    kind: FaultKind
    code: string
    message: string
    /**
     * Whether this failure says anything about the PROVIDER's health, and so whether it
     * should count toward opening the circuit.
     *
     * The distinction the whole breaker rests on: a rejected recipient is a permanent
     * failure that tells us nothing about SES, and letting one typo'd address stall the
     * queue for every tenant would be strictly worse than having no breaker at all. A bad
     * credential, by contrast, fails every message and IS something a probe can detect.
     *
     * Contract and seal errors are permanent but not provider-attributable either: a
     * mismatched NOTIFY_PAYLOAD_KEY fails every message while `transporter.verify()` keeps
     * succeeding, so counting them would open a circuit that immediately probes healthy and
     * closes — a flapping breaker that hides the real problem instead of surfacing it.
     */
    providerFault: boolean
}

function messageOf(error: unknown): string {
    return error instanceof Error ? error.message : String(error)
}

function codeOf(error: unknown, fallback: string): string {
    const candidate = (error as { code?: unknown; name?: unknown } | null) ?? {}
    if (typeof candidate.code === 'string' && candidate.code.length > 0) return candidate.code
    if (typeof candidate.name === 'string' && candidate.name.length > 0) return candidate.name
    return fallback
}

/**
 * Turn a thrown thing into a decision. Pure and exported so the taxonomy is a unit test
 * rather than something only observable during a real provider outage.
 */
export function classify(error: unknown): Verdict {
    // Order matters. `MailRejectedError` is constructed by `asMailRejection`, which already
    // refuses to claim anything `isTransient` accepted — so these two arms cannot both
    // match, and checking the rejection first keeps that guarantee visible here.
    if (error instanceof MailRejectedError) {
        return { kind: 'caller', code: error.code, message: error.message, providerFault: false }
    }
    if (error instanceof ContractError || error instanceof SealError) {
        return { kind: 'ours', code: error.name, message: error.message, providerFault: false }
    }
    if (isTransient(error)) {
        return {
            kind: 'transient',
            code: codeOf(error, 'ETRANSIENT'),
            message: messageOf(error),
            providerFault: true
        }
    }
    return {
        kind: 'ours',
        code: codeOf(error, 'EUNKNOWN'),
        message: messageOf(error),
        providerFault: true
    }
}

// ── dispatch ─────────────────────────────────────────────────────────────────────────

/**
 * The locale the payload asked for, against what this project can actually render.
 *
 * Both sides now ship the same seven catalogues, so this normally returns exactly what the
 * producer resolved. It still WARNS on a miss rather than throwing: a wrong-language email is
 * recoverable, a dropped password reset is not — the same rule the backend's own resolver
 * states. The warning is what turns a silent drift between the two catalogue sets into
 * something visible before a customer finds it.
 */
function resolveLocale(requested: NotifyLocale, messageId: string): MailLocale {
    const normalized = normalizeLocale(requested)
    if (normalized) return normalized
    const fallback = defaultLocale()
    logger.warn({ requested, fallback, messageId }, 'mail: locale not available, falling back')
    return fallback
}

function toBigInt(value: string | null | undefined): bigint | null {
    if (value == null || value.length === 0) return null
    try {
        return BigInt(value)
    } catch {
        // A malformed id must not fail the send — it only costs attribution on the usage
        // event, and the message itself is still correct and wanted.
        return null
    }
}

async function dispatch(
    payload: Extract<EmailPayload, { type: string }>,
    envelope: NotificationEnvelope,
    locale: MailLocale
): Promise<SendResult> {
    const organizationId = toBigInt(envelope.organizationId)
    const timeZone = envelope.timeZone ?? null

    switch (payload.type) {
        case 'password-reset':
            return sendPasswordReset({
                to: payload.to,
                resetUrl: payload.resetUrl,
                expiresAt: new Date(payload.expiresAt),
                timeZone,
                locale,
                organizationId
            })
        case 'invite':
            return sendUserInvite({
                to: payload.to,
                inviteUrl: payload.inviteUrl,
                organizationName: payload.organizationName,
                invitedByName: payload.invitedByName ?? null,
                expiresAt: new Date(payload.expiresAt),
                timeZone,
                locale,
                organizationId,
                ...(payload.isOwner === undefined ? {} : { isOwner: payload.isOwner })
            })
        case 'email-change-verify':
            return sendEmailChangeVerification({
                to: payload.to,
                verifyUrl: payload.verifyUrl,
                locale,
                organizationId
            })
        case 'email-changed-notice':
            return sendEmailChangedNotice({
                to: payload.to,
                newEmail: payload.newEmail,
                locale,
                organizationId
            })
        case 'invoice':
            // The shared contract still names this type, but this project issues no invoices
            // (there is nothing to bill), so nothing produces one. Failing loudly keeps the switch
            // exhaustive and dead-letters a stray message instead of mailing a half-built one.
            throw new ContractError('Invoice emails are not supported by this deployment')
        case 'generic':
            return sendGeneric({
                to: payload.to,
                subject: payload.subject,
                html: payload.html,
                text: payload.text
            })
        default: {
            // Adding a member to EmailPayload without handling it here is a compile error,
            // not a message that silently does nothing.
            const exhaustive: never = payload
            throw new ContractError(`No handler for email type: ${JSON.stringify(exhaustive)}`)
        }
    }
}

// ── the processor ────────────────────────────────────────────────────────────────────

export interface WorkerDeps {
    redis: Redis
    key: Buffer
    breaker: CircuitBreaker
}

/**
 * Process one job.
 *
 * THE CONTRACT WITH BULLMQ, and it is the whole file in one line: **throwing means retry.**
 * Returning means done. So every permanent failure must return via `UnrecoverableError`
 * rather than a bare throw, and every genuinely transient one must throw — getting that
 * backwards either retries a message that can never succeed, or drops one that would have.
 */
export async function processEmailJob(job: Job, deps: WorkerDeps): Promise<void> {
    const startedAt = Date.now()
    let envelope: NotificationEnvelope

    try {
        envelope = parseEnvelope(job.data)
    } catch (error) {
        // Nothing to report on the return lane: without a parsed envelope there is no
        // messageId to report against, and inventing one would create an outbox row that
        // matches nothing.
        logger.error({
            jobId: job.id,
            err: messageOf(error)
        }, 'notify: unparseable envelope, dead-lettering')
        throw new UnrecoverableError(messageOf(error))
    }

    const base = {
        v: 1 as const,
        messageId: envelope.messageId,
        requestId: envelope.requestId,
        channel: envelope.channel,
        type: envelope.type,
        organizationId: envelope.organizationId
    }

    // Claimed BEFORE the provider is touched, and released on any retryable failure — see
    // `dedupe.ts` for why the ordering is the whole point.
    const claimed = await dedupe.claim(deps.redis, envelope.messageId)
    if (!claimed) {
        duplicatesSuppressed.inc({ channel: envelope.channel })
        logger.warn({
            messageId: envelope.messageId,
            type: envelope.type
        }, 'notify: duplicate suppressed, provider not called')
        await publishResult({ ...base, outcome: 'SENT', provider: 'deduped' })
        return
    }

    try {
        const payload = openPayload(envelope, deps.key) as EmailPayload
        const locale = resolveLocale(envelope.locale, envelope.messageId)

        const result = await dispatch(payload, envelope, locale)
        const durationMs = Date.now() - startedAt

        await dedupe.confirm(deps.redis, envelope.messageId)
        await deps.breaker.recordSuccess()

        sendDuration.observe({ channel: 'EMAIL', provider: result.provider }, durationMs / 1_000)
        sendTotal.inc({ channel: 'EMAIL', template: envelope.type, outcome: 'sent' })
        logger.info({
            messageId: envelope.messageId,
            requestId: envelope.requestId,
            type: envelope.type,
            provider: result.provider,
            durationMs
        }, 'notify: sent')

        await publishResult({
            ...base,
            outcome: 'SENT',
            provider: result.provider,
            durationMs,
            attemptNo: job.attemptsMade + 1,
            ...(result.providerMessageId ? { providerMessageId: result.providerMessageId } : {}),
            ...(result.subject ? { subject: result.subject } : {}),
            ...(result.sender ? { sender: result.sender } : {})
        })
    } catch (error) {
        const verdict = classify(error)
        const durationMs = Date.now() - startedAt
        const permanent = verdict.kind !== 'transient'

        // Released on EVERY failure, permanent included — the same rule the WhatsApp worker
        // already follows: nothing was delivered, so nothing needs suppressing.
        //
        // Holding it through a permanent failure used to be harmless because nothing would
        // ever retry. An operator-initiated retry is exactly that something. With the claim
        // held, a retry inside the 15-minute in-flight TTL finds the key, skips the provider
        // and reports `SENT` with provider `deduped` — so the send history would show a
        // delivery that never happened, which is a worse failure than the one dedupe prevents.
        await dedupe.release(deps.redis, envelope.messageId)

        if (verdict.providerFault) await deps.breaker.recordFailure()

        sendTotal.inc({
            channel: 'EMAIL',
            template: envelope.type,
            outcome: permanent ? 'failed_permanent' : 'failed_transient'
        })

        const fields = {
            messageId: envelope.messageId,
            requestId: envelope.requestId,
            type: envelope.type,
            fault: verdict.kind,
            code: verdict.code,
            attempt: job.attemptsMade + 1,
            durationMs,
            err: verdict.message
        }

        if (permanent) {
            logger.error(fields, 'notify: permanent failure, dead-lettering')
            await publishResult({
                ...base,
                outcome: 'FAILED',
                durationMs,
                attemptNo: job.attemptsMade + 1,
                error: { code: verdict.code, message: verdict.message, permanent: true }
            })
            throw new UnrecoverableError(`${verdict.code}: ${verdict.message}`)
        }

        logger.warn(fields, 'notify: transient failure, will retry')

        // The FINAL report is still only sent once the retry budget is spent — otherwise every
        // attempt would write a FAILED usage event for a message that ultimately succeeded, and
        // the failure rate in the reports would be fiction.
        //
        // `final: false` is how an intermediate attempt gets recorded without being counted:
        // the reader appends it to the attempt history and touches nothing else — not the
        // outbox status, not metering. Without it "SMTP timed out four times, then worked"
        // is indistinguishable from "sent first try", which is the whole question support
        // asks when a customer says the email was late.
        const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
        await publishResult({
            ...base,
            outcome: 'FAILED',
            durationMs,
            attemptNo: job.attemptsMade + 1,
            ...(final ? {} : { final: false }),
            error: { code: verdict.code, message: verdict.message, permanent: false }
        })
        throw error
    }
}

export function startEmailWorker(lane: QueueName, deps: WorkerDeps): Worker {
    const connection = createWorkerRedis()
    if (!connection) throw new Error('REDIS_URL is not configured — cannot start a worker.')

    const worker = new Worker(lane, (job) => processEmailJob(job, deps), {
        connection,
        concurrency: concurrencyFor(lane),
        limiter: limiterFor(lane),
        // Comfortably longer than an SMTP round trip plus template rendering. A job whose
        // worker is declared stalled gets re-run, which the dedupe key makes safe but
        // pointless.
        lockDuration: 60_000
    })

    worker.on('failed', (job, err) => {
        logger.warn({ lane, jobId: job?.id, err: err.message }, 'notify: job failed')
    })
    worker.on('error', (err) => {
        logger.error({ lane, err: err.message }, 'notify: worker error')
    })

    logger.info({
        lane,
        concurrency: concurrencyFor(lane),
        limiter: limiterFor(lane)
    }, 'notify: worker started')
    return worker
}

/** For `src/index.ts`: the producer connection every dep shares. */
export function workerRedis(): Redis {
    const redis = getRedis()
    if (!redis) throw new Error('REDIS_URL is not configured.')
    return redis
}
