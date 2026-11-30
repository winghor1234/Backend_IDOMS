import { LANGUAGE_CATALOG, isCatalogLanguage } from '@/common/locale/catalog';

/**
 * The seven locales the PRODUCT ITSELF is translated into, and the ONE place they are declared.
 *
 * Before this file the set lived in five independent copies — `MAIL_LOCALES`
 * (`infra/mail/i18n`), `LOCALE_TAGS` (`modules/me/me.schema`), the `MAIL_DEFAULT_LOCALE`
 * env enum, a hand-written five-key object in a since-removed module's schema, and
 * `platform-admin.schema`'s re-use of the mail tuple. They had already drifted in ORDER,
 * and would have drifted in MEMBERSHIP the first time a sixth language shipped. All of
 * them now derive from this tuple.
 *
 * ORDER IS LOAD-BEARING: `infra/mail/i18n/i18n.test.ts` asserts this exact sequence.
 *
 * WHAT THIS SET IS, NOW THAT CONTENT LANGUAGES ARE DYNAMIC. These are the languages WE ship
 * strings for: mail catalogues here, and message bundles, fonts and date-fns locales in the
 * frontends. Membership is a fact about the build — a language is in this tuple only because
 * somebody wrote and shipped its translations — so it is correctly a compile-time constant and
 * correctly the same for every tenant.
 *
 * It is NO LONGER the set of languages a tenant's CATALOG may be written in. That set is
 * per-organization, lives in `organization_language`, is drawn from `LANGUAGE_CATALOG`, and is
 * read through `resolveOrgLanguages()`. A tenant can publish Japanese dish names without us
 * shipping a single Japanese UI string; the chrome falls back to a locale that IS in this
 * tuple. Reach for `UI_LOCALES` when the question is "do we have strings for this?", and for
 * the org's enabled set when the question is "may a tenant type in this?".
 *
 * Base tags, not BCP-47. Stored values are regional (`en-US`, `lo-LA`); `normalizeLocale`
 * narrows them. Deliberately the same set the frontends ship as `SUPPORTED_LANGS`, with
 * one known exception that is NOT drift for this module to fix: the landing site ships only
 * `lo`/`en`.
 */
export const UI_LOCALES = ['en', 'lo', 'th', 'zh', 'vi', 'ja', 'ko'] as const;
export type UiLocale = (typeof UI_LOCALES)[number];

/**
 * @deprecated Name retained so no call site had to change in the commit that split this
 * constant in two. Every remaining reference means "a locale we ship strings for" — prefer
 * `UI_LOCALES`, which says so. A locale a TENANT may author content in is not this.
 */
export const CONTENT_LOCALES = UI_LOCALES;

/**
 * Any catalog language code — `'ja'`, `'zh-Hant'`, `'lo'`.
 *
 * Deliberately `string` and not a union. The set is per-organization and lives in the
 * database, so no compile-time union could describe it, and a narrower type here would only
 * force a cast at every boundary where a locale comes off the wire or out of a row. Validation
 * happens where the organization is in scope: `isCatalogLanguage` for "does this language
 * exist at all", and the org's enabled set for "may THIS tenant use it".
 */
export type ContentLocale = string;

/**
 * Last-resort locale when nothing was requested and no organization is in scope — a guest
 * route with no tenant, or a row whose org was deleted. `en` rather than the Lao-first
 * product default on purpose: with no tenant resolved there is nothing to be Lao-first
 * ABOUT, and `en` is the one locale every catalogue is guaranteed to carry.
 */
export const PLATFORM_DEFAULT_LOCALE: UiLocale = 'en';

/** Narrowing guard — the only place the UI tuple is tested for membership. */
export function isContentLocale(value: string | null | undefined): value is UiLocale {
  return !!value && (UI_LOCALES as readonly string[]).includes(value);
}

/** Alias that says what it checks. Prefer this at new call sites. */
export const isUiLocale = isContentLocale;

/**
 * `en-US` -> `en`, `lo-LA` -> `lo`, `zh-Hans-CN` -> `zh`, `TH` -> `th`.
 *
 * Anything we do not SHIP STRINGS FOR returns null rather than a guess, so every caller
 * decides its own fallback explicitly. `Organization.locale` is validated as loose BCP-47
 * (`organization.schema.ts:90-95` accepts `fr-CA`), so this rejecting is not theoretical.
 *
 * Use this for the interface: mail catalogues, the language picker, `MAIL_DEFAULT_LOCALE`.
 * For a locale a tenant may have AUTHORED content in, use `normalizeContentLocale` — this one
 * would reject `ja` and flatten `zh-Hant` to `zh`, silently serving the wrong translation.
 */
export function normalizeLocale(tag: string | null | undefined): UiLocale | null {
  if (!tag) return null;
  const base = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isContentLocale(base) ? base : null;
}

/**
 * The content-side counterpart: `'ja'` survives, `'zh-Hant'` survives as itself, `'en-US'`
 * narrows to `'en'`, and anything outside `LANGUAGE_CATALOG` is null.
 *
 * The exact-match attempt comes FIRST and is what separates this from `normalizeLocale`.
 * Splitting on the separator up front would turn `zh-Hant` into `zh` — Traditional silently
 * served as Simplified, which is wrong in a way no error would ever surface. Only when the
 * whole tag is unknown do we retry on the primary subtag, so a browser sending `ja-JP` still
 * resolves to the `ja` a tenant actually authored.
 */
export function normalizeContentLocale(tag: string | null | undefined): ContentLocale | null {
  if (!tag) return null;
  const trimmed = tag.trim();
  if (!trimmed) return null;
  if (isCatalogLanguage(trimmed)) return trimmed;

  // Case-insensitive exact match: `ZH-HANT` and `zh-hant` both mean `zh-Hant`.
  const lower = trimmed.toLowerCase();
  const exact = LOWER_INDEX.get(lower);
  if (exact) return exact;

  // `?? ''` because `noUncheckedIndexedAccess` types `[0]` as possibly-undefined; an empty
  // string is not a catalog code, so it falls through to null exactly as an unknown tag does.
  const primary = lower.split(/[-_]/)[0] ?? '';
  return isCatalogLanguage(primary) ? primary : null;
}

/**
 * Lowercased code -> canonical code. Built from the catalog so a new entry needs no edit here.
 * `catalog.ts` imports only `common/geo/countries`, which itself imports nothing, so the
 * catalog is fully evaluated before this module body runs.
 */
const LOWER_INDEX: ReadonlyMap<string, string> = new Map(
  LANGUAGE_CATALOG.map((e) => [e.code.toLowerCase(), e.code]),
);
