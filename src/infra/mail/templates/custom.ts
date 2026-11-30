import { defaultLocale, stringsFor, type MailLocale } from '@/infra/mail/i18n';
import type { RenderedTemplate } from '@/infra/mail/templates/layout';
import { escapeHtml, renderLayout, renderText } from '@/infra/mail/templates/layout';

export interface CustomTemplateInput {
  /** Which catalogue the chrome renders against. The BODY is never translated. */
  locale?: MailLocale | null;
  subject: string;
  body: string;
  /**
   * Treat `body` as HTML rather than plain text.
   *
   * Off by default, and that default is the safe one: a plain-text body is escaped, so a
   * `<script>` someone pastes in becomes visible text instead of markup. Turning it on is
   * the operator saying "I wrote this markup on purpose".
   */
  bodyIsHtml?: boolean;
  /**
   * Wrap the body in the NAFRI layout — header, footer, preheader, the real font stack.
   *
   * On by default, because a test is usually asking "does our mail look right", and that
   * question is only answered by the same chrome a real message carries. Off answers the
   * narrower question underneath it: did the transport deliver these bytes at all, with
   * nothing of ours in between to blame.
   */
  wrap?: boolean;
}

/** Block-level tags whose close is a line break once the markup is gone. */
const BLOCK_CLOSE = /<\/(?:p|div|h[1-6]|li|tr|blockquote)\s*>/gi;

/**
 * A readable text/plain alternative for an HTML body.
 *
 * Crude on purpose — this is a diagnostic tool, not a mail-to-text converter, and the
 * alternative existing at all matters more than it being faithful. Every message still
 * ships both parts, because a multipart message missing one is itself a spam signal.
 */
function toPlainText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(BLOCK_CLOSE, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    // Last, or it would decode the ampersands of the entities above.
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Escaped plain text as HTML, with the paragraph breaks the writer typed preserved.
 *
 * A blank line starts a new `<p>`; a single newline is a `<br>`. Without this a pasted
 * multi-line body collapses into one run-on paragraph and the preview looks broken in a
 * way that has nothing to do with what is being tested.
 */
function paragraphsFromText(body: string): string[] {
  return body
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0)
    .map((block) => escapeHtml(block).replace(/\n/g, '<br>'));
}

/**
 * A message a staffer composed, rather than one of the four the product sends by itself.
 *
 * It exists to answer the questions the fixed templates cannot: does this SMTP account
 * actually reach Gmail, does our chrome survive this client, does anything arrive at all.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THIS TEMPLATE ACCEPTS CALLER CONTENT, AND THAT IS WHY THE CONTROL MOVED
 *
 *   Every other template here mints its own URLs precisely so this process cannot be asked
 *   to put an arbitrary link in a message from our sending domain. That guarantee cannot
 *   hold for a composer — the body IS caller content. So the control is not here: the
 *   producer (nafri-backend) restricts who a composed message may be addressed to, and
 *   audits every send. Rendering stays open because rendering delivers nothing.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */
export function renderCustom(input: CustomTemplateInput): RenderedTemplate {
  const strings = stringsFor(input.locale ?? defaultLocale());
  const bodyIsHtml = input.bodyIsHtml ?? false;
  const wrap = input.wrap ?? true;

  // An ARRAY, because `renderLayout` styles each entry as its own `<p>`. Joining them into
  // one string instead produces `<p style="…">first</p><p>second</p>` — the second and
  // every later paragraph silently lose the font, colour and margin the first one gets.
  const bodyParagraphs = bodyIsHtml ? [input.body] : paragraphsFromText(input.body);
  const bodyText = bodyIsHtml ? toPlainText(input.body) : input.body;

  if (!wrap) {
    return {
      subject: input.subject,
      // No NAFRI chrome at all — that is the point of the toggle. A bare body still needs
      // a document around it, or a client is left guessing the charset.
      html: bodyIsHtml
        ? input.body
        : `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body>${bodyParagraphs.map((p) => `<p>${p}</p>`).join('')}</body>
</html>`,
      text: bodyText,
    };
  }

  return {
    subject: input.subject,
    html: renderLayout({
      preheader: input.subject,
      heading: input.subject,
      // `paragraphs` are inserted unescaped by design — see its docblock. Plain-text bodies
      // were escaped in `paragraphsFromText`; an HTML body is the operator's own markup.
      paragraphs: bodyParagraphs,
      footer: strings.common.footerAutomated,
    }),
    text: renderText({
      heading: input.subject,
      paragraphs: [bodyText],
      footer: strings.common.footerAutomated,
    }),
  };
}
