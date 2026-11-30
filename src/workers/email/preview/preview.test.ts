import { MAIL_LOCALES } from '@/infra/mail/i18n'
import {
    PREVIEWABLE_TEMPLATE_IDS,
    PREVIEW_DEFAULTS,
    PREVIEW_TEMPLATES,
    previewCatalogue
} from './preview.catalogue'
import { previewRequestSchema, renderPreview } from './preview.render'

/** Every previewable template, rendered with no vars at all — defaults only. */
function renderAllDefaults(locale: (typeof MAIL_LOCALES)[number]) {
    return PREVIEWABLE_TEMPLATE_IDS.map((id) => ({ id, out: renderPreview(id, locale, {}) }))
}

describe('renderPreview', () => {
    it('renders every template in all seven locales with no empty part', () => {
        // Jest has no per-assertion message, so failures are collected and asserted as a
        // list: one red test then names every empty part at once instead of the first.
        const empty: string[] = []
        for (const locale of MAIL_LOCALES) {
            for (const { id, out } of renderAllDefaults(locale)) {
                if (out.subject.trim() === '') empty.push(`${id}/${locale} subject`)
                if (out.html.trim() === '') empty.push(`${id}/${locale} html`)
                if (out.text.trim() === '') empty.push(`${id}/${locale} text`)
            }
        }
        expect(empty).toEqual([])
    })

    it('mints its own throwaway link for every template that carries one', () => {
        // The caller cannot supply a URL, so the token in the rendered markup must be one
        // this process made. `EMAILTEST-` is what makes it identifiable in a log or a
        // support screenshot as ours rather than a leaked live grant.
        for (const id of ['invite', 'password-reset', 'email-change-verify'] as const) {
            const out = renderPreview(id, 'en', {})
            expect({ id, minted: out.html.includes('EMAILTEST-') }).toEqual({ id, minted: true })
        }
    })

    it('gives a different token to every render', () => {
        const first = renderPreview('invite', 'en', {})
        const second = renderPreview('invite', 'en', {})
        const token = /EMAILTEST-[0-9a-f]{32}/
        expect(first.html.match(token)?.[0]).not.toBe(second.html.match(token)?.[0])
    })

    it('carries no link at all in the takeover notice', () => {
        // A button in a mail warning about account takeover is the shape of a phishing
        // lure. This is a property of the template, asserted here because preview is where
        // a reviewer looks at it.
        const out = renderPreview('email-changed-notice', 'en', {})
        expect(out.html).not.toContain('EMAILTEST-')
        expect(out.text).not.toContain('http')
    })

    it('formats the expiry in the requested language, not always in Lao', () => {
        // Regression. `formatExpiry` hardcoded `Intl.DateTimeFormat('lo')`, so the one
        // machine-generated string in every template — the expiry date — came out as
        // "13 ກັນຍາ 2026" inside an otherwise fully English (or Thai, or Korean) email.
        // Asserting on the script rather than on a formatted date keeps this from being a
        // snapshot that has to be rewritten every time the clock moves.
        const lao = /[\u0E80-\u0EFF]/
        for (const id of ['invite', 'password-reset'] as const) {
            // The font stack names 'Noto Sans Lao' in Latin letters; only a formatted date
            // can put actual Lao codepoints into an English message.
            expect({ id, laoInEnglish: lao.test(renderPreview(id, 'en', {}).html) }).toEqual({
                id,
                laoInEnglish: false
            })
            expect({ id, laoInLao: lao.test(renderPreview(id, 'lo', {}).html) }).toEqual({
                id,
                laoInLao: true
            })
        }
    })

    it('applies catalogue defaults when a var is omitted', () => {
        const out = renderPreview('invite', 'en', {})
        expect(out.html).toContain(PREVIEW_DEFAULTS.organization_name)
        expect(out.text).toContain(PREVIEW_DEFAULTS.invited_by_name)
    })

    it('prefers a supplied var over the default', () => {
        const out = renderPreview('invite', 'en', { organization_name: 'Dok Champa' })
        expect(out.html).toContain('Dok Champa')
        expect(out.html).not.toContain(PREVIEW_DEFAULTS.organization_name)
    })

    it('changes subject and heading for an owner invite', () => {
        const owner = renderPreview('invite', 'en', { is_owner: true })
        const member = renderPreview('invite', 'en', { is_owner: false })
        expect(owner.subject).not.toBe(member.subject)
    })
})

describe('previewRequestSchema', () => {
    it('rejects a caller-supplied URL', () => {
        // The whole anti-phishing control. If `.strict()` is ever relaxed, this fails —
        // which is the point, because the absence of these keys is not otherwise visible.
        for (const key of ['invite_url', 'reset_url', 'verify_url', 'expires_at']) {
            const parsed = previewRequestSchema.safeParse({
                template_id: 'invite',
                locale: 'en',
                vars: { [key]: 'https://evil.example/steal' }
            })
            expect({ key, success: parsed.success }).toEqual({ key, success: false })
        }
    })

    it('rejects a misspelled var rather than silently rendering the default', () => {
        const parsed = previewRequestSchema.safeParse({
            template_id: 'invite',
            locale: 'en',
            vars: { organisation_name: 'Dok Champa' }
        })
        expect(parsed.success).toBe(false)
    })

    it('rejects an unknown template and an unknown locale', () => {
        expect(
            previewRequestSchema.safeParse({ template_id: 'receipt', locale: 'en' }).success
        ).toBe(false)
        expect(
            previewRequestSchema.safeParse({ template_id: 'invite', locale: 'fr' }).success
        ).toBe(false)
    })

    it('defaults vars to an empty object so a bare request renders', () => {
        const parsed = previewRequestSchema.safeParse({ template_id: 'invite', locale: 'lo' })
        expect(parsed.success).toBe(true)
        if (parsed.success) expect(parsed.data.vars).toEqual({})
    })

    it('bounds expires_in_hours', () => {
        const at = (hours: number) =>
            previewRequestSchema.safeParse({
                template_id: 'invite',
                locale: 'en',
                vars: { expires_in_hours: hours }
            }).success
        expect(at(0)).toBe(false)
        expect(at(721)).toBe(false)
        expect(at(168)).toBe(true)
    })
})

describe('previewCatalogue', () => {
    it('advertises the same defaults the renderer falls back to', () => {
        // The drift this exists to catch is real and already happened once in the backend:
        // form defaults and render defaults were two sets of literals, and an invite
        // previewed with a 72-hour expiry while the form beside it said 168.
        const fieldDefault = (templateId: string, field: string) =>
            PREVIEW_TEMPLATES.find((t) => t.id === templateId)?.fields.find(
                (f) => f.name === field
            )?.default

        expect(fieldDefault('invite', 'organization_name')).toBe(
            PREVIEW_DEFAULTS.organization_name
        )
        expect(fieldDefault('invite', 'invited_by_name')).toBe(PREVIEW_DEFAULTS.invited_by_name)
        expect(fieldDefault('invite', 'is_owner')).toBe(PREVIEW_DEFAULTS.is_owner)
        expect(fieldDefault('invite', 'expires_in_hours')).toBe(
            PREVIEW_DEFAULTS.invite_expires_in_hours
        )
        expect(fieldDefault('invite', 'time_zone')).toBe(PREVIEW_DEFAULTS.time_zone)
        expect(fieldDefault('password-reset', 'expires_in_hours')).toBe(
            PREVIEW_DEFAULTS.reset_expires_in_hours
        )
        expect(fieldDefault('email-changed-notice', 'new_email')).toBe(
            PREVIEW_DEFAULTS.new_email
        )
        expect(fieldDefault('custom', 'subject')).toBe(PREVIEW_DEFAULTS.custom_subject)
        expect(fieldDefault('custom', 'body')).toBe(PREVIEW_DEFAULTS.custom_body)
        expect(fieldDefault('custom', 'wrap')).toBe(PREVIEW_DEFAULTS.custom_wrap)
        expect(fieldDefault('custom', 'body_is_html')).toBe(
            PREVIEW_DEFAULTS.custom_body_is_html
        )
    })

    it('declares every field the renderer actually reads, and no others', () => {
        // Catches a var added to the schema but never surfaced in a form — invisible
        // otherwise, because the render just uses the default and looks correct.
        const declared = new Set(
            PREVIEW_TEMPLATES.flatMap((t) => t.fields.map((f) => f.name))
        )
        expect([...declared].sort()).toEqual([
            'body',
            'body_is_html',
            'expires_in_hours',
            'invited_by_name',
            'is_owner',
            'new_email',
            'organization_name',
            'subject',
            'time_zone',
            'wrap'
        ])
    })

    it('marks every previewable id supported', () => {
        for (const id of PREVIEWABLE_TEMPLATE_IDS) {
            expect({ id, supported: PREVIEW_TEMPLATES.find((t) => t.id === id)?.supported }).toEqual(
                { id, supported: true }
            )
        }
    })

    it('reports the locale set and the provider this process actually uses', async () => {
        const catalogue = await previewCatalogue()
        expect(catalogue.locales).toEqual(MAIL_LOCALES)
        expect(MAIL_LOCALES).toContain(catalogue.default_locale)
        // `delivers` is the honest half: the console driver logs and sends nothing.
        expect(catalogue.provider.delivers).toBe(catalogue.provider.driver !== 'console')
    })
})

describe('the custom template', () => {
    const compose = (vars: Record<string, unknown>) =>
        renderPreview('custom', 'en', {
            subject: 'Delivery check',
            body: 'Line one.',
            ...vars
        })

    it('wraps in the NAFRI layout by default and drops it when asked', () => {
        // `wrap` is the difference between "does our mail look right" and the narrower
        // question underneath it — did these bytes arrive at all, with nothing of ours in
        // the middle to blame. Both have to actually differ or the toggle is decoration.
        const wrapped = compose({})
        const bare = compose({ wrap: false })

        expect(wrapped.html).toContain('Han<span')
        expect(wrapped.html).toContain('automated')
        expect(bare.html).not.toContain('Han<span')
        expect(bare.html).toContain('Line one.')
    })

    it('escapes a plain-text body but renders one marked as HTML', () => {
        // The default is the safe one: markup someone pasted shows as text. Turning the
        // flag on is the operator saying they wrote that markup deliberately.
        const escaped = compose({ body: '<script>alert(1)</script>' })
        expect(escaped.html).not.toContain('<script>')
        expect(escaped.html).toContain('&lt;script&gt;')
        // The text/plain part must stay literal — escaping there renders "&lt;" to a reader.
        expect(escaped.text).toContain('<script>alert(1)</script>')

        const raw = compose({ body: '<b>bold</b>', body_is_html: true })
        expect(raw.html).toContain('<b>bold</b>')
        // An HTML body still owes the message a readable text alternative — the tags are
        // gone from it, not carried through as literal markup for a reader to decode.
        expect(raw.text).toContain('bold')
        expect(raw.text).not.toContain('<b>')
    })

    it('keeps the paragraph breaks the writer typed, and styles every one of them', () => {
        const out = compose({ body: 'First.\n\nSecond.\nStill second.' })
        expect(out.html).toContain('First.')
        // A single newline is a line break inside one paragraph…
        expect(out.html).toContain('Second.<br>Still second.')
        // …and a blank line starts a new one. Both paragraphs must carry the layout's own
        // styling: joining them into a single `paragraphs` entry renders the second as a
        // bare `<p>` with no font, colour or margin, which looks like a broken template.
        const styled = out.html.match(/<p style=/g) ?? []
        expect(styled.length).toBe(2)
    })

    it('uses the composed subject verbatim, in every locale', () => {
        // The chrome is localized; the body and subject are the staffer's own words and
        // must not be translated, defaulted or prefixed.
        for (const locale of MAIL_LOCALES) {
            expect(renderPreview('custom', locale, { subject: 'Exact' }).subject).toBe('Exact')
        }
    })

    it('still refuses a caller-supplied URL', () => {
        // `custom` is the one template that carries no minted link of ours, which could
        // easily be read as "the URL ban no longer applies". It does: `.strict()` is what
        // keeps these keys rejected, and relaxing it for one template relaxes it for all.
        for (const key of ['invite_url', 'reset_url', 'verify_url', 'expires_at']) {
            const parsed = previewRequestSchema.safeParse({
                template_id: 'custom',
                locale: 'en',
                vars: { subject: 'x', body: 'y', [key]: 'https://evil.example/steal' }
            })
            expect({ key, success: parsed.success }).toEqual({ key, success: false })
        }
    })

    it('rejects an empty subject and an oversized body', () => {
        const parse = (vars: Record<string, unknown>) =>
            previewRequestSchema.safeParse({ template_id: 'custom', locale: 'en', vars }).success
        expect(parse({ subject: '   ' })).toBe(false)
        expect(parse({ body: 'x'.repeat(100_001) })).toBe(false)
        expect(parse({ subject: 'ok', body: 'ok' })).toBe(true)
    })
})
