import { randomBytes } from 'node:crypto'
import { z } from 'zod'
import { MAIL_LOCALES, type MailLocale } from '@/infra/mail/i18n'
import { renderEmailChangedNotice } from '@/infra/mail/templates/email-changed-notice'
import { renderCustom } from '@/infra/mail/templates/custom'
import { renderEmailChangeVerify } from '@/infra/mail/templates/email-change-verify'
import { renderInvite } from '@/infra/mail/templates/invite'
import type { RenderedTemplate } from '@/infra/mail/templates/layout'
import { renderPasswordReset } from '@/infra/mail/templates/password-reset'
import { buildInviteUrl } from '@/infra/notify/links/invite-link'
import { buildResetUrl } from '@/infra/notify/links/reset-link'
import { buildVerifyEmailChangeUrl } from '@/infra/notify/links/verify-email-change-link'
import {
    PREVIEWABLE_TEMPLATE_IDS,
    PREVIEW_DEFAULTS,
    type PreviewableTemplateId
} from './preview.catalogue'

/**
 * Rendering a transactional email on demand, so a staffer can see what an invite actually
 * looks like in Lao before a customer does.
 *
 * Two things this deliberately is NOT — both carried over verbatim from the backend service
 * this replaces, because both are still exactly as true here:
 *
 * 1. **Not a template editor.** It calls the SAME functions the worker's real send path
 *    calls (`renderInvite` and friends), so a preview that looks right proves the real
 *    message is right. Nothing here has its own copy of the markup — the moment it did, the
 *    tool would start lying. Moving it into this process is what makes that guarantee hold
 *    again: while it lived in nafri-backend it was proving the backend's copy correct, and
 *    the worker's copy is the one that now does the sending.
 *
 * 2. **Not a way to put an arbitrary link in a message from our own domain.** Every URL is
 *    minted HERE from the real link builders with a throwaway token; the caller cannot
 *    supply one. An endpoint that accepted `invite_url` would be a phishing generator
 *    wearing an internal-tool badge.
 *
 * On (2), note what the schema below does NOT accept: `invite_url`, `reset_url`,
 * `verify_url`, `expires_at`. That absence is the control, and `.strict()` is what keeps it
 * from being bypassed by a key nobody thought to reject.
 */

/**
 * Tokens are minted per render and are not redeemable — nothing writes them anywhere. The
 * `EMAILTEST` prefix is so a token that turns up in a log or a support screenshot is
 * instantly identifiable as ours rather than a leaked live grant.
 */
function throwawayToken(): string {
    return `EMAILTEST-${randomBytes(16).toString('hex')}`
}

/** `expires_in_hours` from the caller, resolved against now. */
function expiresAt(hours: number): Date {
    return new Date(Date.now() + hours * 60 * 60 * 1000)
}

/**
 * Every variable any of the four templates accepts, in one flat object. Flat rather than a
 * discriminated union because the field sets are disjoint and every one is optional — the
 * renderer supplies the same defaults the catalogue advertises.
 *
 * `.strict()` matters twice over: a mistyped `organisation_name` should be a 400 the caller
 * can see rather than a silently ignored key that renders the default and looks like a
 * template bug, and it is what makes the absent-URL list above enforceable.
 */
export const previewVarsSchema = z
    .object({
        organization_name: z.string().trim().min(1).max(200).optional(),
        invited_by_name: z.string().trim().max(200).nullish(),
        is_owner: z.boolean().optional(),
        /** Drives the rendered expiry line only; nothing is granted, so nothing expires. */
        expires_in_hours: z.number().int().min(1).max(720).optional(),
        new_email: z.email().max(320).optional(),
        /** IANA zone for the expiry line. `formatExpiry` already falls back on a bad one. */
        time_zone: z.string().trim().max(64).nullish(),

        // ── `custom` only ────────────────────────────────────────────────────────────
        //
        // The composed message. These are the one place a caller's own words reach a
        // rendered email, so note what is and is not being relaxed: `.strict()` still
        // stands, and `invite_url`/`reset_url`/`verify_url`/`expires_at` are still absent
        // and still rejected. What changed is that `custom` has no minted URL to protect,
        // because it has no link of ours in it at all. The control on WHO a composed
        // message may be sent to lives in the producer, which is the process that sends.
        subject: z.string().trim().min(1).max(200).optional(),
        /** 100 KB. Larger than any test worth typing, smaller than the 64 KB body cap is. */
        body: z.string().max(100_000).optional(),
        wrap: z.boolean().optional(),
        body_is_html: z.boolean().optional()
    })
    .strict()

export type PreviewVars = z.infer<typeof previewVarsSchema>

export const previewRequestSchema = z
    .object({
        template_id: z.enum(PREVIEWABLE_TEMPLATE_IDS),
        locale: z.enum(MAIL_LOCALES),
        vars: previewVarsSchema.default({})
    })
    .strict()

export type PreviewRequest = z.infer<typeof previewRequestSchema>

/**
 * Render without sending: it exercises the exact template function and locale catalogue a
 * real send would, and touches no provider at all.
 */
export function renderPreview(
    templateId: PreviewableTemplateId,
    locale: MailLocale,
    vars: PreviewVars
): RenderedTemplate {
    switch (templateId) {
        case 'invite':
            return renderInvite({
                locale,
                inviteUrl: buildInviteUrl(throwawayToken()),
                organizationName: vars.organization_name ?? PREVIEW_DEFAULTS.organization_name,
                invitedByName: vars.invited_by_name ?? PREVIEW_DEFAULTS.invited_by_name,
                isOwner: vars.is_owner ?? PREVIEW_DEFAULTS.is_owner,
                expiresAt: expiresAt(
                    vars.expires_in_hours ?? PREVIEW_DEFAULTS.invite_expires_in_hours
                ),
                timeZone: vars.time_zone ?? PREVIEW_DEFAULTS.time_zone
            })
        case 'password-reset':
            return renderPasswordReset({
                locale,
                resetUrl: buildResetUrl(throwawayToken()),
                expiresAt: expiresAt(
                    vars.expires_in_hours ?? PREVIEW_DEFAULTS.reset_expires_in_hours
                ),
                timeZone: vars.time_zone ?? PREVIEW_DEFAULTS.time_zone
            })
        case 'email-change-verify':
            return renderEmailChangeVerify({
                locale,
                verifyUrl: buildVerifyEmailChangeUrl(throwawayToken())
            })
        case 'email-changed-notice':
            return renderEmailChangedNotice({
                locale,
                newEmail: vars.new_email ?? PREVIEW_DEFAULTS.new_email
            })
        case 'custom':
            return renderCustom({
                locale,
                subject: vars.subject ?? PREVIEW_DEFAULTS.custom_subject,
                body: vars.body ?? PREVIEW_DEFAULTS.custom_body,
                wrap: vars.wrap ?? PREVIEW_DEFAULTS.custom_wrap,
                bodyIsHtml: vars.body_is_html ?? PREVIEW_DEFAULTS.custom_body_is_html
            })
        default: {
            // Unreachable for anything the zod enum accepts; exists so adding a member to
            // PREVIEWABLE_TEMPLATE_IDS without a case here is a compile error.
            const exhaustive: never = templateId
            throw new Error(`Unsupported preview template: ${String(exhaustive)}`)
        }
    }
}
