import type { MailLocale } from '@/infra/mail/i18n';
import { interpolate, stringsFor } from '@/infra/mail/i18n';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { escapeHtml, formatExpiry, renderLayout, renderText } from '@/infra/mail/templates/layout';

export interface InviteTemplateInput {
  locale: MailLocale;
  inviteUrl: string;
  organizationName: string;
  /** Who sent it, when known. Absent falls back to the impersonal phrasing. */
  invitedByName?: string | null;
  expiresAt: Date;
  /** Owner invites read differently: "set up your workspace" vs "join one". */
  isOwner?: boolean;
  /** IANA zone for the expiry line — the org's, so the reader sees their own clock. */
  timeZone?: string | null;
}

/**
 * Sent when a membership is created with `credential: 'invite'`, and on every resend —
 * from the tenant portal, from the staff console's member tab, and on org creation for
 * the incoming owner.
 */
export function renderInvite(input: InviteTemplateInput): RenderedTemplate {
  const t = stringsFor(input.locale);
  const org = input.organizationName;
  const vars = { org, name: input.invitedByName ?? '' };

  const subject = interpolate(input.isOwner ? t.invite.subjectOwner : t.invite.subjectMember, vars);
  const heading = interpolate(input.isOwner ? t.invite.headingOwner : t.invite.headingMember, vars);

  const introKey = input.invitedByName
    ? input.isOwner
      ? t.invite.introOwnerBy
      : t.invite.introMemberBy
    : input.isOwner
      ? t.invite.introOwner
      : t.invite.introMember;
  const intro = interpolate(introKey, vars);

  const expires = interpolate(t.common.expiresOn, {
    expires: formatExpiry(input.expiresAt, input.locale, input.timeZone),
  });

  const cta = { label: t.invite.cta, url: input.inviteUrl };

  return {
    subject,
    html: renderLayout({
      preheader: intro,
      heading,
      paragraphs: [escapeHtml(intro)],
      cta,
      footnotes: [escapeHtml(expires), escapeHtml(t.invite.ignore)],
      footer: t.common.footerAutomated,
      fallbackLabel: t.common.buttonFallback,
    }),
    text: renderText({
      heading,
      paragraphs: [intro],
      cta,
      footnotes: [expires, t.invite.ignore],
      footer: t.common.footerAutomated,
    }),
  };
}
