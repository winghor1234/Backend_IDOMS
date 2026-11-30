import { UI_LOCALES, type UiLocale, normalizeLocale } from '@/common/locale';
import { env } from '@/config/env';
import { en } from '@/infra/mail/i18n/en';
import type { MailStrings } from '@/infra/mail/i18n/en';
import { ja } from '@/infra/mail/i18n/ja';
import { ko } from '@/infra/mail/i18n/ko';
import { lo } from '@/infra/mail/i18n/lo';
import { th } from '@/infra/mail/i18n/th';
import { vi } from '@/infra/mail/i18n/vi';
import { zh } from '@/infra/mail/i18n/zh';

/**
 * The seven product locales. An ALIAS of `CONTENT_LOCALES` (`@/common/locale`) since the
 * content-translation work consolidated the set — mail catalogues and vendor-authored
 * content must be translatable into exactly the same languages, and keeping two tuples
 * meant a sixth language would ship to one and not the other.
 *
 * The name stays because every mail call site reads well with it, and `MailLocale` stays
 * as a type alias so no importer changed.
 */
export const MAIL_LOCALES = UI_LOCALES;
export type MailLocale = UiLocale;

const CATALOGUES: Record<MailLocale, MailStrings> = { en, lo, th, zh, vi, ja, ko };

export type { MailStrings };

/**
 * `en-US` -> `en`, `lo-LA` -> `lo`, `zh-Hans-CN` -> `zh`. Anything we don't ship returns
 * null, and `resolveLocale` falls back to `MAIL_DEFAULT_LOCALE` rather than rendering a
 * half-translated message.
 *
 * Re-exported from `@/common/locale` rather than reimplemented — this was the original
 * implementation and is now shared with the content-translation resolver, so the two can
 * never disagree about what `zh-Hans-CN` means.
 */
export { normalizeLocale };

export function stringsFor(locale: MailLocale): MailStrings {
  return CATALOGUES[locale];
}

/** The configured fallback, already narrowed by the env enum. */
export function defaultLocale(): MailLocale {
  return env.MAIL_DEFAULT_LOCALE;
}

/**
 * Fill `{{token}}` placeholders. Values are inserted RAW — callers escape for HTML at
 * the template layer, because the same string is also used for the text/plain body,
 * where escaping would render `&amp;` to the reader.
 */
export function interpolate(template: string, vars: Record<string, string> = {}): string {
  return template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => vars[key] ?? match);
}
