import type { MailLocale } from '@/infra/mail/i18n';

/**
 * The shared shell every NAFRI email renders into.
 *
 * Email HTML is not web HTML. The constraints driving every choice below:
 *   - TABLE layout, not flex/grid. Outlook's Word rendering engine supports neither.
 *   - Every style INLINE. Gmail strips `<style>` blocks in some contexts, and a
 *     stripped stylesheet turns a designed message into unstyled black text.
 *   - Explicit background colours on every cell. A transparent body inherits whatever
 *     the client paints behind it, which in a dark-mode client is black text on black.
 *   - A SYSTEM font stack, no webfonts. Lao, Thai, Chinese and Vietnamese all have to
 *     render, and a client that can't fetch a font falls back to something that may not
 *     cover the script at all. `Noto Sans Lao` first for the primary market, then the
 *     platform UI faces, then generic sans.
 *   - A preheader: the grey snippet a client shows next to the subject. Left empty it
 *     leaks whatever text comes first, which here would be the wordmark.
 */

/** Brand palette, mirrored from the portal's `globals.css`. */
const BRAND = '#f54a00'; // Flame Orange — primary action
const BRAND_DEEP = '#c23a00'; // Ember — strong text
const INK = '#1a1a1a';
const MUTED = '#6b6b6b';
const HAIRLINE = '#e6e6e6';
const CANVAS = '#f4f4f4'; // Mist
const SURFACE = '#ffffff';

const FONT_STACK =
  "'Noto Sans Lao', 'Noto Sans Thai', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif";

/** Minimal HTML escape for any value interpolated into a body. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * A human expiry, in the reader's language and the venue's timezone.
 *
 * The implementation this replaces used `.toUTCString()` — so a Vientiane café owner
 * reading a Lao email was told the link expired at a UTC timestamp, seven hours off
 * their own clock. `Intl` is in the Node runtime already; there is no reason to ship
 * the wrong number.
 */
export function formatExpiry(date: Date, locale: MailLocale, timeZone?: string | null): string {
  try {
    return new Intl.DateTimeFormat(locale, {
      dateStyle: 'long',
      timeStyle: 'short',
      timeZone: timeZone || 'UTC',
    }).format(date);
  } catch {
    // An invalid IANA zone from the DB must not take down a send.
    return date.toUTCString();
  }
}

export interface LayoutInput {
  /** Grey snippet shown beside the subject in the inbox list. */
  preheader: string;
  heading: string;
  /** Body paragraphs, ALREADY escaped — some carry intentional `<strong>`. */
  paragraphs: string[];
  cta?: { label: string; url: string };
  /** Small print under the button: expiry, single-use, "ignore this email". */
  footnotes?: string[];
  /** Localized "this is automated, don't reply" line. */
  footer: string;
  /** Localized "if the button doesn't work, paste this" label. */
  fallbackLabel?: string;
}

export function renderLayout(input: LayoutInput): string {
  const { preheader, heading, paragraphs, cta, footnotes = [], footer, fallbackLabel } = input;

  const body = paragraphs
    .map((p) => `<p style="margin:0 0 16px;font-size:16px;line-height:26px;color:${INK};">${p}</p>`)
    .join('');

  // A bulletproof button: padded anchor inside its own table, so Outlook renders the
  // background even though it ignores padding on an <a>.
  const button = cta
    ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:28px 0 8px;">
         <tr><td align="center" bgcolor="${BRAND}" style="border-radius:8px;">
           <a href="${cta.url}" style="display:inline-block;padding:14px 28px;font-family:${FONT_STACK};font-size:16px;font-weight:600;line-height:20px;color:#ffffff;text-decoration:none;border-radius:8px;">${escapeHtml(cta.label)}</a>
         </td></tr>
       </table>`
    : '';

  // The raw URL, always. A click-tracking rewrite, an over-eager security gateway, or
  // a plain-text-preferring client can all render the button useless.
  const fallback =
    cta && fallbackLabel
      ? `<p style="margin:16px 0 0;font-size:13px;line-height:20px;color:${MUTED};">${escapeHtml(fallbackLabel)}</p>
         <p style="margin:6px 0 0;font-size:13px;line-height:20px;word-break:break-all;"><a href="${cta.url}" style="color:${BRAND_DEEP};text-decoration:underline;">${escapeHtml(cta.url)}</a></p>`
      : '';

  const notes = footnotes.length
    ? footnotes
        .map(
          (n) =>
            `<p style="margin:14px 0 0;font-size:13px;line-height:20px;color:${MUTED};">${n}</p>`,
        )
        .join('')
    : '';

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(heading)}</title>
</head>
<body style="margin:0;padding:0;background-color:${CANVAS};">
<div style="display:none;font-size:1px;color:${CANVAS};line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;">${escapeHtml(preheader)}</div>
<table role="presentation" cellpadding="0" cellspacing="0" border="0" width="100%" style="background-color:${CANVAS};">
  <tr>
    <td align="center" style="padding:32px 16px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;background-color:${SURFACE};border-radius:12px;border:1px solid ${HAIRLINE};">
        <tr>
          <td style="padding:28px 32px 0;font-family:${FONT_STACK};">
            <span style="font-size:20px;font-weight:700;letter-spacing:-0.01em;color:${INK};">Han<span style="color:${BRAND}">kha</span></span>
          </td>
        </tr>
        <tr>
          <td style="padding:20px 32px 32px;font-family:${FONT_STACK};">
            <h1 style="margin:0 0 16px;font-size:22px;line-height:30px;font-weight:700;color:${INK};">${escapeHtml(heading)}</h1>
            ${body}
            ${button}
            ${fallback}
            ${notes}
          </td>
        </tr>
      </table>
      <table role="presentation" cellpadding="0" cellspacing="0" border="0" width="600" style="width:100%;max-width:600px;">
        <tr>
          <td style="padding:20px 32px;font-family:${FONT_STACK};font-size:12px;line-height:18px;color:${MUTED};" align="center">${escapeHtml(footer)}</td>
        </tr>
      </table>
    </td>
  </tr>
</table>
</body>
</html>`;
}

/** Assemble the text/plain alternative from the same pieces. */
export function renderText(parts: {
  heading: string;
  paragraphs: string[];
  cta?: { label: string; url: string };
  footnotes?: string[];
  footer: string;
}): string {
  const lines: string[] = [parts.heading, '', ...parts.paragraphs];
  if (parts.cta) lines.push('', `${parts.cta.label}: ${parts.cta.url}`);
  if (parts.footnotes?.length) lines.push('', ...parts.footnotes);
  lines.push('', parts.footer);
  return lines.join('\n');
}

/** What every template returns. */
export interface RenderedTemplate {
  subject: string;
  html: string;
  text: string;
}
