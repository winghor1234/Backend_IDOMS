import type { MailLocale } from '@/infra/mail/i18n';
import { interpolate, stringsFor } from '@/infra/mail/i18n';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { escapeHtml, formatExpiry, renderLayout, renderText } from '@/infra/mail/templates/layout';

export interface PasswordResetTemplateInput {
  locale: MailLocale;
  resetUrl: string;
  /** Rendered as a human date; the DB grant behind the link is what actually expires. */
  expiresAt: Date;
  timeZone?: string | null;
}

/**
 * Serves all three reset paths — self-service `/auth/forgot-password`, the tenant
 * admin's `/users/:id/send-password-reset`, and the staff console's org-member one.
 * They share a single grant slot on `User`, so they share a single message.
 *
 * Says nothing about which account, which org, or who asked: this lands in an inbox
 * that may not belong to the requester.
 */
export function renderPasswordReset(input: PasswordResetTemplateInput): RenderedTemplate {
  const t = stringsFor(input.locale);

  const expires = interpolate(t.common.expiresOn, {
    expires: formatExpiry(input.expiresAt, input.locale, input.timeZone),
  });
  const cta = { label: t.passwordReset.cta, url: input.resetUrl };

  return {
    subject: t.passwordReset.subject,
    html: renderLayout({
      preheader: t.passwordReset.intro,
      heading: t.passwordReset.heading,
      paragraphs: [escapeHtml(t.passwordReset.intro)],
      cta,
      footnotes: [escapeHtml(expires), escapeHtml(t.passwordReset.ignore)],
      footer: t.common.footerAutomated,
      fallbackLabel: t.common.buttonFallback,
    }),
    text: renderText({
      heading: t.passwordReset.heading,
      paragraphs: [t.passwordReset.intro],
      cta,
      footnotes: [expires, t.passwordReset.ignore],
      footer: t.common.footerAutomated,
    }),
  };
}
