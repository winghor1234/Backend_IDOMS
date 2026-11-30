import type { MailLocale } from '@/infra/mail/i18n';
import { stringsFor } from '@/infra/mail/i18n';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { escapeHtml, renderLayout, renderText } from '@/infra/mail/templates/layout';

export interface EmailChangeVerifyTemplateInput {
  locale: MailLocale;
  verifyUrl: string;
}

/**
 * Sent to the NEW inbox: the click is what proves the address can receive mail before
 * the login actually moves. Its 24h window is fixed in `me.service.ts`, so the expiry
 * line is a constant string rather than a formatted date.
 */
export function renderEmailChangeVerify(input: EmailChangeVerifyTemplateInput): RenderedTemplate {
  const t = stringsFor(input.locale);
  const cta = { label: t.emailChangeVerify.cta, url: input.verifyUrl };

  return {
    subject: t.emailChangeVerify.subject,
    html: renderLayout({
      preheader: t.emailChangeVerify.intro,
      heading: t.emailChangeVerify.heading,
      paragraphs: [escapeHtml(t.emailChangeVerify.intro)],
      cta,
      footnotes: [escapeHtml(t.emailChangeVerify.expires), escapeHtml(t.emailChangeVerify.ignore)],
      footer: t.common.footerAutomated,
      fallbackLabel: t.common.buttonFallback,
    }),
    text: renderText({
      heading: t.emailChangeVerify.heading,
      paragraphs: [t.emailChangeVerify.intro],
      cta,
      footnotes: [t.emailChangeVerify.expires, t.emailChangeVerify.ignore],
      footer: t.common.footerAutomated,
    }),
  };
}
