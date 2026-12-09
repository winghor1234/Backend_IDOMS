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


function throwawayToken(): string {
    return `EMAILTEST-${randomBytes(16).toString('hex')}`
}

/** `expires_in_hours` from the caller, resolved against now. */
function expiresAt(hours: number): Date {
    return new Date(Date.now() + hours * 60 * 60 * 1000)
}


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
