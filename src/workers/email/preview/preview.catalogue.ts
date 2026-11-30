import { env } from '@/config/env'
import { MAIL_LOCALES, defaultLocale, type MailLocale } from '@/infra/mail/i18n'
import { getWorkerMailProvider } from '../mail-provider'
import { resolveEmailConfig } from '../mail-provider'

/**
 * The preview catalogue: which templates can be previewed, what each one accepts, and what
 * a missing variable falls back to.
 *
 * This travelled here from nafri-backend's `email-tests.service.ts` together with the
 * templates themselves, and it had to. A field list that lives in one service while the
 * markup it describes lives in another is a duplicate, and the duplicate is what drifts —
 * the backend hit exactly that when its form defaults and its render defaults were two
 * sets of literals, and an invite previewed with a 72-hour expiry while the form beside it
 * said 168.
 *
 * Two facts below belong to the PRODUCER, not to this worker: how long a real invitation
 * and a real reset grant actually live. This process mints no tokens and reads no database,
 * so it cannot know them. The values are production's, and nafri-backend overlays its own
 * when it proxies this catalogue — a standalone caller (notify-console) gets these, which
 * is why they are kept true rather than rounded to something tidy.
 */

export const PREVIEWABLE_TEMPLATE_IDS = [
    'invite',
    'password-reset',
    'email-change-verify',
    'email-changed-notice',
    'custom'
] as const

export type PreviewableTemplateId = (typeof PREVIEWABLE_TEMPLATE_IDS)[number]

/**
 * The ONE place a preview default is written down.
 *
 * Two consumers read it: the catalogue advertises them so a client can prefill its form,
 * and `renderPreview()` falls back to them when a caller omits a var. Keeping those the
 * same object is the whole point — see the drift described above.
 */
export const PREVIEW_DEFAULTS = {
    organization_name: 'NAFRI Demo Organization',
    invited_by_name: 'Souksavanh P.',
    is_owner: false,
    /** 7 days — nafri-backend's `INVITE_TTL_MS`. Overlaid by the producer when it proxies. */
    invite_expires_in_hours: 168,
    /** nafri-backend's `RESET_TOKEN_EXPIRE_HOURS` default. Overlaid the same way. */
    reset_expires_in_hours: 12,
    time_zone: 'Asia/Vientiane',
    new_email: 'new.address@example.com',
    custom_subject: 'NAFRI test message',
    custom_body:
        'This is a test message sent from the NAFRI platform console.\n\n' +
        'If you are reading it, delivery is working.',
    custom_wrap: true,
    custom_body_is_html: false
} as const

/** One field a client renders an input for. Mirrors the template's own input type. */
export interface PreviewField {
    name: string
    /**
     * `multiline` is `string` plus a hint: render a textarea, not a single-line input. A
     * composed body typed into an `<input>` is unreadable by the third line.
     */
    type: 'string' | 'multiline' | 'boolean' | 'number' | 'email'
    required: boolean
    /** Prefilled so the form is useful before anything is typed. */
    default: string | boolean | number | null
    help?: string
}

export interface PreviewTemplate {
    id: string
    name: string
    /** Where the markup lives, so a reader can be pointed at the source. */
    source: string
    /** What triggers this message in production. */
    trigger: string
    supported: boolean
    /** Present only when `supported` is false. */
    unsupported_reason?: string
    attachments: boolean
    fields: PreviewField[]
}

export const PREVIEW_TEMPLATES: PreviewTemplate[] = [
    {
        id: 'invite',
        name: 'User invitation',
        source: 'src/infra/mail/templates/invite.ts',
        trigger: "Membership created with credential 'invite', and every resend.",
        supported: true,
        attachments: false,
        fields: [
            {
                name: 'organization_name',
                type: 'string',
                required: true,
                default: PREVIEW_DEFAULTS.organization_name
            },
            {
                name: 'invited_by_name',
                type: 'string',
                required: false,
                default: PREVIEW_DEFAULTS.invited_by_name,
                help: 'Blank falls back to the impersonal phrasing.'
            },
            {
                name: 'is_owner',
                type: 'boolean',
                required: false,
                default: PREVIEW_DEFAULTS.is_owner,
                help: 'Owner invites read "set up" rather than "join" — different subject and heading.'
            },
            {
                name: 'expires_in_hours',
                type: 'number',
                required: false,
                default: PREVIEW_DEFAULTS.invite_expires_in_hours,
                help: 'Defaults to the real invitation lifetime.'
            },
            {
                name: 'time_zone',
                type: 'string',
                required: false,
                default: PREVIEW_DEFAULTS.time_zone,
                help: 'IANA zone the expiry line is formatted in — the org’s, so the reader sees their own clock.'
            }
        ]
    },
    {
        id: 'password-reset',
        name: 'Password reset',
        source: 'src/infra/mail/templates/password-reset.ts',
        trigger:
            'Self-service forgot-password, admin-issued reset, and the staff console reset. Names ' +
            'no account and no organization by design — it can land in the wrong inbox.',
        supported: true,
        attachments: false,
        fields: [
            {
                name: 'expires_in_hours',
                type: 'number',
                required: false,
                default: PREVIEW_DEFAULTS.reset_expires_in_hours,
                help: 'Defaults to RESET_TOKEN_EXPIRE_HOURS on the producing server.'
            },
            {
                name: 'time_zone',
                type: 'string',
                required: false,
                default: PREVIEW_DEFAULTS.time_zone,
                help: 'IANA zone the expiry line is formatted in.'
            }
        ]
    },
    {
        id: 'email-change-verify',
        name: 'Email change — verify',
        source: 'src/infra/mail/templates/email-change-verify.ts',
        trigger: 'Sent to the NEW address when a user requests an email change.',
        supported: true,
        attachments: false,
        // Every string in this template is a constant; the 24h window is fixed in me.service.
        fields: []
    },
    {
        id: 'email-changed-notice',
        name: 'Email change — notice',
        source: 'src/infra/mail/templates/email-changed-notice.ts',
        trigger: 'Sent to the OLD address when a user requests an email change.',
        supported: true,
        attachments: false,
        fields: [
            {
                name: 'new_email',
                type: 'email',
                required: true,
                default: PREVIEW_DEFAULTS.new_email,
                help: 'Carries no link at all — a button in a takeover warning is the shape of a lure.'
            }
        ]
    },
    {
        id: 'custom',
        name: 'Custom message',
        source: 'src/infra/mail/templates/custom.ts',
        trigger:
            'Nothing sends this by itself. It exists so a staffer can check delivery, ' +
            'rendering or a specific mailbox without triggering a real invite.',
        supported: true,
        attachments: false,
        fields: [
            {
                name: 'subject',
                type: 'string',
                required: true,
                default: PREVIEW_DEFAULTS.custom_subject
            },
            {
                name: 'body',
                type: 'multiline',
                required: true,
                default: PREVIEW_DEFAULTS.custom_body,
                help: 'A blank line starts a new paragraph.'
            },
            {
                name: 'wrap',
                type: 'boolean',
                required: false,
                default: PREVIEW_DEFAULTS.custom_wrap,
                help: 'Off sends the body bare — no header, no footer, nothing of ours to blame.'
            },
            {
                name: 'body_is_html',
                type: 'boolean',
                required: false,
                default: PREVIEW_DEFAULTS.custom_body_is_html,
                help: 'Off escapes the body, so pasted markup shows as text instead of rendering.'
            }
        ]
    }
]

export interface PreviewCatalogue {
    provider: {
        driver: string
        /** False on the `console` driver, which logs and sends nothing. */
        delivers: boolean
        default_from: string
    }
    locales: readonly MailLocale[]
    default_locale: MailLocale
    templates: PreviewTemplate[]
}

/**
 * The provider block is reported from HERE rather than from the backend, and that is the
 * part of this move that actually changes an answer. Under the queue it is this process
 * that owns the transport, so the backend reporting its own `MAIL_PROVIDER` would describe
 * a driver no longer doing the sending — and would keep describing it after step 5 deletes
 * that config entirely.
 */
export async function previewCatalogue(): Promise<PreviewCatalogue> {
    // Both come from the RESOLVED config, not from env: the platform console can point this
    // worker at a different SMTP account without a restart, and a catalogue that still named
    // the boot-time driver would have the preview screen reporting the wrong sender.
    const config = await resolveEmailConfig()
    const driver = (await getWorkerMailProvider()).driver
    return {
        provider: {
            driver,
            delivers: driver !== 'console',
            default_from: config.defaultFrom.value
        },
        locales: MAIL_LOCALES,
        default_locale: defaultLocale(),
        templates: PREVIEW_TEMPLATES
    }
}
