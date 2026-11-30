import { country, regionRank, subregionRank } from '@/common/geo/countries';

/**
 * The languages a tenant may publish CONTENT in — the menu an organization picks from when it
 * adds a language in Settings ▸ Language.
 *
 * WHY A CODE CONSTANT AND NOT A TABLE. Two of these fields are facts about the build, not
 * about any tenant: `has_ui_bundle` says whether the frontends actually ship message bundles,
 * fonts and a date-fns locale for that language, and `intl_tag` is the tag `Intl` is known to
 * accept. Neither can be true because a row says so. What IS per-tenant — which of these a
 * given org uses, in what order, with which UI fallback — lives in `organization_language`.
 *
 * WHY A CURATED LIST AND NOT FREE TEXT. `entity_translation.locale` is the join key for every
 * translated read. Left open, one tenant's `ja`, another's `jp` and a third's `japanese` would
 * all be distinct languages that no formatter, font stack or fallback rule could reason about.
 * A closed set keeps the column meaningful and keeps `Intl` predictable.
 *
 * ADDING A LANGUAGE is one entry here — no migration, because the per-org rows reference the
 * code as a string. Adding a UI language is a different and much larger job (bundles in nine
 * apps); flipping `has_ui_bundle` without doing that work would render untranslated keys.
 *
 * Codes are capped at 8 characters to match `entity_translation.locale` and
 * `organization_language.code`. That admits a script subtag (`zh-Hant`) but not a full
 * language-script-region tag; nothing in the product has needed one.
 */
export interface LanguageCatalogEntry {
  /** Stored verbatim in `entity_translation.locale`. Max 8 chars. */
  code: string;
  /** Endonym — what speakers call it. Shown first in every picker. */
  native_name: string;
  /** For an admin who cannot read the endonym. */
  english_name: string;
  /** BCP-47 tag for `Intl.DateTimeFormat` / `Intl.NumberFormat`. */
  intl_tag: string;
  /** Writing direction. Nothing renders RTL today; carried so a future Arabic is layout-only. */
  direction: 'ltr' | 'rtl';
  /**
   * True only where the frontends genuinely ship UI strings. A `false` language renders its
   * chrome in the org's configured fallback instead — that is the whole point of the feature.
   */
  has_ui_bundle: boolean;
  /**
   * ISO 3166-1 alpha-2 of the country whose flag stands for this language in a picker.
   *
   * A LANGUAGE IS NOT A COUNTRY, and this field is a UI affordance, not a fact — Arabic is not
   * Saudi, Spanish is not only Spain, and English is neither Britain nor America. It exists
   * because a flag is the fastest thing to find in a long list of scripts, many of which a
   * given admin cannot read. Derived from the region subtag of `intl_tag` so the two can never
   * drift, with one deliberate override: English shows 🇬🇧, not 🇺🇸.
   */
  flag_code: string;
  /** Path under the API origin, never a full URL — the host varies by deploy. */
  flag_url: string;
  /**
   * Continent of `flag_code`: Asia | Oceania | Europe | Americas | Africa | Antarctic.
   *
   * DERIVED FROM THE FLAG, DELIBERATELY. A language does not belong to a continent — Spanish
   * is spoken far more in the Americas than in Europe, and English is not a European language
   * in any useful sense. What this field is for is a picker filter, and a filter that
   * disagreed with the flag on the same row would read as a bug: if Spanish shows 🇪🇸 it must
   * be findable under Europe. Tying both to `flag_code` makes that impossible to get wrong.
   */
  region: string;
  /** UN M49 subregion of `flag_code` — the "zone" a picker groups by. */
  subregion: string;
}

const entry = (
  code: string,
  native_name: string,
  english_name: string,
  intl_tag: string,
  has_ui_bundle = false,
  direction: 'ltr' | 'rtl' = 'ltr',
  /** Overrides the region subtag of `intl_tag`. Only English needs one — see `flag_code`. */
  flag_code = intl_tag.split('-').pop()!.toUpperCase(),
): LanguageCatalogEntry => ({
  code,
  native_name,
  english_name,
  intl_tag,
  direction,
  has_ui_bundle,
  flag_code,
  flag_url: `/static/flags/${flag_code.toLowerCase()}.svg`,
  // Empty only if `flag_code` is not a real country, which `countries.test.ts` forbids.
  region: country(flag_code)?.region ?? '',
  subregion: country(flag_code)?.subregion ?? '',
});

/**
 * Regional neighbours and common tourist languages first, then the rest alphabetically by
 * English name. The seven with `has_ui_bundle: true` are exactly the frontends' `UI_LOCALES`.
 */
export const LANGUAGE_CATALOG: readonly LanguageCatalogEntry[] = [
  // The seven that ship UI bundles.
  entry('lo', 'ລາວ', 'Lao', 'lo-LA', true),
  // 🇬🇧 rather than the 🇺🇸 that `en-US` would derive: the tag exists to pick number and date
  // formats, and inheriting a flag from it would be an accident, not a decision.
  entry('en', 'English', 'English', 'en-US', true, 'ltr', 'GB'),
  entry('th', 'ไทย', 'Thai', 'th-TH', true),
  entry('zh', '中文', 'Chinese (Simplified)', 'zh-CN', true),
  entry('vi', 'Tiếng Việt', 'Vietnamese', 'vi-VN', true),
  entry('ja', '日本語', 'Japanese', 'ja-JP', true),
  entry('ko', '한국어', 'Korean', 'ko-KR', true),

  // Content-only: a tenant may publish in these, the chrome falls back.
  entry('zh-Hant', '繁體中文', 'Chinese (Traditional)', 'zh-TW'),
  entry('km', 'ភាសាខ្មែរ', 'Khmer', 'km-KH'),
  entry('my', 'မြန်မာ', 'Burmese', 'my-MM'),
  entry('ms', 'Bahasa Melayu', 'Malay', 'ms-MY'),
  entry('id', 'Bahasa Indonesia', 'Indonesian', 'id-ID'),
  // Renamed from `tl` (Tagalog): Filipino is the Philippines' official language and the
  // register content is actually written in; Tagalog is the base variety it standardises.
  // Safe as a rename rather than an addition — no `tl` row existed in any tenant's
  // `organization_language`, no `entity_translation` carried it, and it shipped no bundle.
  entry('fil', 'Wikang Filipino', 'Filipino', 'fil-PH'),
  entry('hi', 'हिन्दी', 'Hindi', 'hi-IN'),
  entry('bn', 'বাংলা', 'Bengali', 'bn-BD'),
  entry('ta', 'தமிழ்', 'Tamil', 'ta-IN'),
  entry('ne', 'नेपाली', 'Nepali', 'ne-NP'),
  entry('si', 'සිංහල', 'Sinhala', 'si-LK'),
  entry('fr', 'Français', 'French', 'fr-FR'),
  entry('de', 'Deutsch', 'German', 'de-DE'),
  entry('es', 'Español', 'Spanish', 'es-ES'),
  entry('pt', 'Português', 'Portuguese', 'pt-PT'),
  entry('it', 'Italiano', 'Italian', 'it-IT'),
  entry('nl', 'Nederlands', 'Dutch', 'nl-NL'),
  entry('ru', 'Русский', 'Russian', 'ru-RU'),
  entry('pl', 'Polski', 'Polish', 'pl-PL'),
  entry('tr', 'Türkçe', 'Turkish', 'tr-TR'),
  entry('sv', 'Svenska', 'Swedish', 'sv-SE'),
  entry('da', 'Dansk', 'Danish', 'da-DK'),
  entry('nb', 'Norsk bokmål', 'Norwegian', 'nb-NO'),
  entry('fi', 'Suomi', 'Finnish', 'fi-FI'),
  entry('cs', 'Čeština', 'Czech', 'cs-CZ'),
  entry('uk', 'Українська', 'Ukrainian', 'uk-UA'),
  entry('el', 'Ελληνικά', 'Greek', 'el-GR'),
  entry('ar', 'العربية', 'Arabic', 'ar-SA', false, 'rtl'),
  entry('he', 'עברית', 'Hebrew', 'he-IL', false, 'rtl'),
  entry('fa', 'فارسی', 'Persian', 'fa-IR', false, 'rtl'),
  entry('ur', 'اردو', 'Urdu', 'ur-PK', false, 'rtl'),

  // Added after the original curation. Grouped geographically like the block above rather
  // than alphabetically, because that is this file's convention — and because display order
  // is computed by `LANGUAGE_CATALOG_BY_REGION` anyway, where array position only breaks a
  // tie inside one zone.

  // South-East Asia, completing the region this product sells into.
  entry('tet', 'Tetun', 'Tetum', 'tet-TL'),
  entry('jv', 'Basa Jawa', 'Javanese', 'jv-ID'),
  entry('su', 'Basa Sunda', 'Sundanese', 'su-ID'),

  // South Asia by speaker count. Each is a distinct script, not a variant of Hindi.
  entry('te', 'తెలుగు', 'Telugu', 'te-IN'),
  entry('mr', 'मराठी', 'Marathi', 'mr-IN'),
  entry('pa', 'ਪੰਜਾਬੀ', 'Punjabi', 'pa-IN'),
  entry('gu', 'ગુજરાતી', 'Gujarati', 'gu-IN'),
  entry('ml', 'മലയാളം', 'Malayalam', 'ml-IN'),
  entry('kn', 'ಕನ್ನಡ', 'Kannada', 'kn-IN'),
] as const;

const BY_CODE = new Map(LANGUAGE_CATALOG.map((e) => [e.code, e]));

/** The entry for a code, or undefined. Case-sensitive: codes are stored exactly as listed. */
export function catalogEntry(code: string | null | undefined): LanguageCatalogEntry | undefined {
  return code ? BY_CODE.get(code) : undefined;
}

/** Membership test — the one place a content language code is validated against the catalog. */
export function isCatalogLanguage(code: string | null | undefined): boolean {
  return !!code && BY_CODE.has(code);
}

/**
 * Codes a UI fallback may point at. A fallback that shipped no bundle would render raw i18n
 * keys, so `POST`/`PATCH` refuse anything outside this set.
 */
export function uiBundleCodes(): string[] {
  return LANGUAGE_CATALOG.filter((e) => e.has_ui_bundle).map((e) => e.code);
}

/**
 * The same catalog, ordered for a GROUPED picker: continents in the order `countries.ts`
 * defines (Asia first — this is a Lao product), zones nearest-first inside a continent,
 * languages that ship a UI bundle first inside a zone, and the hand-curated `LANGUAGE_CATALOG`
 * order breaking any remaining tie.
 *
 * Sorted here, once at module load, rather than in each of the five frontends. A picker that
 * renders this array and starts a new heading whenever `subregion` changes gets contiguous
 * groups for free — no client-side sort, no second ordering to keep in step with this one.
 *
 * `LANGUAGE_CATALOG` keeps its own order. That order is what the migration backfilled with and
 * what a flat list should show; this is a view, not a replacement.
 */
export const LANGUAGE_CATALOG_BY_REGION: readonly LanguageCatalogEntry[] = LANGUAGE_CATALOG.map(
  (entry, index) => ({ entry, index }),
)
  .sort(
    (a, b) =>
      regionRank(a.entry.region) - regionRank(b.entry.region) ||
      subregionRank(a.entry.subregion) - subregionRank(b.entry.subregion) ||
      Number(b.entry.has_ui_bundle) - Number(a.entry.has_ui_bundle) ||
      a.index - b.index,
  )
  .map(({ entry }) => entry);
