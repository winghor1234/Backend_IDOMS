import type { MailLocale } from '@/infra/mail/i18n';
import { interpolate, stringsFor } from '@/infra/mail/i18n';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { escapeHtml, renderLayout, renderText } from '@/infra/mail/templates/layout';

/** Where a "that wasn't me" reply actually reaches a human. One definition, now that the
 *  email worker renders from this tree rather than a forked copy of it — matches the
 *  commented MAIL_REPLY_TO in .env.example. */
const SUPPORT_EMAIL = 'support@hankha.la';

export interface EmailChangedNoticeTemplateInput {
  locale: MailLocale;
  /** The address the account is being moved TO. */
  newEmail: string;
}

/**
 * Sent to the OLD inbox: a heads-up that a takeover was requested. Deliberately carries
 * NO link — the only safe action from here is "go change your password", and a button
 * in a mail warning about account takeover is exactly the shape of a phishing lure. The
 * `recovery` line is the one avenue back for someone who no longer holds this address'
 * password: a plain support contact, still no link, so it can't be mistaken for the CTA
 * `warning` deliberately withholds.
 */
export function renderEmailChangedNotice(input: EmailChangedNoticeTemplateInput): RenderedTemplate {
  const t = stringsFor(input.locale);
  const intro = interpolate(t.emailChangedNotice.intro, { email: input.newEmail });
  // The address is the one piece of attacker-supplied data in this message.
  const introHtml = interpolate(t.emailChangedNotice.intro, {
    email: `<strong>${escapeHtml(input.newEmail)}</strong>`,
  });
  const recovery = interpolate(t.emailChangedNotice.recovery, { support: SUPPORT_EMAIL });

  return {
    subject: t.emailChangedNotice.subject,
    html: renderLayout({
      preheader: t.emailChangedNotice.heading,
      heading: t.emailChangedNotice.heading,
      paragraphs: [introHtml, escapeHtml(t.emailChangedNotice.warning), escapeHtml(recovery)],
      footer: t.common.footerAutomated,
    }),
    text: renderText({
      heading: t.emailChangedNotice.heading,
      paragraphs: [intro, t.emailChangedNotice.warning, recovery],
      footer: t.common.footerAutomated,
    }),
  };
}
