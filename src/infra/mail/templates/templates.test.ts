import { renderEmailChangedNotice } from '@/infra/mail/templates/email-changed-notice';
import { renderInvite } from '@/infra/mail/templates/invite';
import { formatExpiry } from '@/infra/mail/templates/layout';
import { renderPasswordReset } from '@/infra/mail/templates/password-reset';

const EXPIRES = new Date('2026-09-07T04:12:00Z');

describe('renderInvite', () => {
  const base = {
    inviteUrl: 'https://app.example.org/accept-invite?token=abc',
    organizationName: 'Dok Champa',
    expiresAt: EXPIRES,
  };

  it('uses the owner wording for an owner invite and the member wording otherwise', () => {
    const owner = renderInvite({ ...base, locale: 'en', isOwner: true });
    const member = renderInvite({ ...base, locale: 'en' });

    expect(owner.subject).toBe('Set up Dok Champa on NAFRI');
    expect(member.subject).toBe("You're invited to join Dok Champa");
  });

  it('names the inviter when known, and stays impersonal when not', () => {
    const named = renderInvite({ ...base, locale: 'en', invitedByName: 'Souk' });
    const anon = renderInvite({ ...base, locale: 'en' });

    // `invitedByName` was declared but never passed by any caller before this change,
    // so every invite ever rendered read "You have been invited".
    expect(named.text).toContain('Souk invited you to join Dok Champa');
    expect(anon.text).toContain('You have been invited to join Dok Champa');
  });

  it('renders in the requested locale, subject included', () => {
    const lo = renderInvite({ ...base, locale: 'lo' });
    expect(lo.subject).toBe('ທ່ານໄດ້ຮັບເຊີນເຂົ້າຮ່ວມ Dok Champa');
    expect(lo.html).toContain('ຕັ້ງລະຫັດຜ່ານ ແລະ ເຂົ້າສູ່ລະບົບ');
  });

  it('escapes an organization name in the HTML but not in the text body', () => {
    const evil = renderInvite({
      ...base,
      locale: 'en',
      organizationName: '<script>alert(1)</script>',
    });
    expect(evil.html).not.toContain('<script>');
    expect(evil.html).toContain('&lt;script&gt;');
    // The text/plain part must stay literal — escaping there renders "&lt;" to a reader.
    expect(evil.text).toContain('<script>alert(1)</script>');
  });

  it('always includes the raw URL alongside the button', () => {
    // Click-tracking rewrites and security gateways both break the button; the pasteable
    // link is the fallback that keeps an invite usable.
    const out = renderInvite({ ...base, locale: 'en' });
    expect(out.html).toContain(base.inviteUrl);
    expect(out.text).toContain(base.inviteUrl);
  });
});

describe('renderPasswordReset', () => {
  it('reveals nothing about the account it belongs to', () => {
    const out = renderPasswordReset({
      locale: 'en',
      resetUrl: 'https://app.example.org/reset-password?token=xyz',
      expiresAt: EXPIRES,
    });
    // This lands in an inbox that may not belong to whoever asked. No email, no org.
    expect(out.subject).toBe('Reset your password');
    expect(out.text).not.toMatch(/@/);
  });

  it('translates the subject line, not just the body', () => {
    expect(
      renderPasswordReset({ locale: 'th', resetUrl: 'https://x/y', expiresAt: EXPIRES }).subject,
    ).toBe('ตั้งรหัสผ่านใหม่');
  });
});

describe('renderEmailChangedNotice', () => {
  it('carries NO link — a takeover warning with a button is a phishing lure', () => {
    const out = renderEmailChangedNotice({ locale: 'en', newEmail: 'new@demo.test' });
    expect(out.html).not.toContain('<a href');
    expect(out.text).toContain('new@demo.test');
  });

  it('gives the old owner a plain-text recovery contact, still no link', () => {
    const out = renderEmailChangedNotice({ locale: 'en', newEmail: 'new@demo.test' });
    expect(out.text).toContain('support@hankha.la');
    expect(out.html).toContain('support@hankha.la');
    expect(out.html).not.toContain('<a href');
  });

  it('escapes the attacker-supplied address in HTML', () => {
    const out = renderEmailChangedNotice({
      locale: 'en',
      newEmail: '"><img src=x onerror=alert(1)>',
    });
    expect(out.html).not.toContain('<img');
    expect(out.html).toContain('&lt;img');
  });
});

describe('formatExpiry', () => {
  it('renders in the venue timezone, not UTC', () => {
    // The implementation this replaced used .toUTCString(), so a Vientiane owner was
    // shown a time seven hours off their own clock.
    const vientiane = formatExpiry(EXPIRES, 'en', 'Asia/Vientiane');
    const utc = formatExpiry(EXPIRES, 'en', 'UTC');
    expect(vientiane).not.toBe(utc);
    expect(vientiane).toContain('11:12');
  });

  it('falls back to UTC rather than throwing on a bad IANA zone from the DB', () => {
    expect(formatExpiry(EXPIRES, 'en', 'Not/AZone')).toBe(EXPIRES.toUTCString());
  });
});
