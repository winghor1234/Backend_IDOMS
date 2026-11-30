import {
  clearOrgLanguagesCache,
  resolveOrgLanguages,
  type OrgLanguagesSource,
} from '@/common/locale/org-languages';
import { normalizeContentLocale, UI_LOCALES } from '@/common/locale/locales';
import { catalogEntry, isCatalogLanguage, uiBundleCodes } from '@/common/locale/catalog';

/**
 * The kernel that decides which languages a tenant publishes in.
 *
 * Everything downstream — the translation editor's tabs, whether a request resolves to
 * Thai, whether an import cell is accepted — is a read of this, so its fallbacks matter more
 * than its happy path.
 */

const ORG = 7n;

function source(
  base: string | null,
  rows: Array<{
    code: string;
    enabled?: boolean;
    ui_enabled?: boolean;
    ui_fallback_code?: string | null;
    sort_order?: number;
  }>,
): OrgLanguagesSource {
  return {
    async load() {
      return {
        base,
        rows: rows.map((r, i) => ({
          code: r.code,
          enabled: r.enabled ?? true,
          // Matches the column default: every row written before the interface switch existed
          // was offered in the picker, and the migration's `DEFAULT true` preserved that.
          ui_enabled: r.ui_enabled ?? true,
          ui_fallback_code: r.ui_fallback_code ?? null,
          sort_order: r.sort_order ?? i,
        })),
      };
    },
  };
}

beforeEach(() => clearOrgLanguagesCache());

describe('catalog', () => {
  it('flags exactly the languages the apps ship an interface for', () => {
    // If these ever disagree, a tenant can pick a UI fallback that renders raw i18n keys.
    expect(uiBundleCodes().sort()).toEqual([...UI_LOCALES].sort());
  });

  it('every catalog code fits the VARCHAR(8) columns that store it', () => {
    // `entity_translation.locale` and `organization_language.code` are both VARCHAR(8); a
    // longer code would be a runtime insert failure, not a compile error.
    for (const entry of [...uiBundleCodes(), 'zh-Hant', 'ja']) {
      expect(entry.length).toBeLessThanOrEqual(8);
    }
  });

  it('rejects a code that is not in the catalog', () => {
    expect(isCatalogLanguage('klingon')).toBe(false);
    expect(isCatalogLanguage('ja')).toBe(true);
  });
});

describe('normalizeContentLocale', () => {
  it('keeps a script subtag instead of flattening it', () => {
    // The whole reason this exists alongside `normalizeLocale`: `zh-Hant` -> `zh` would serve
    // Simplified where Traditional was asked for, and nothing would ever report it.
    expect(normalizeContentLocale('zh-Hant')).toBe('zh-Hant');
  });

  it('narrows a regional tag to the language a tenant actually authored', () => {
    expect(normalizeContentLocale('ja-JP')).toBe('ja');
    expect(normalizeContentLocale('en-US')).toBe('en');
  });

  it('is case-insensitive about a script subtag', () => {
    expect(normalizeContentLocale('ZH-HANT')).toBe('zh-Hant');
  });

  it('returns null for a language outside the catalog rather than guessing', () => {
    expect(normalizeContentLocale('xx')).toBeNull();
    expect(normalizeContentLocale('')).toBeNull();
    expect(normalizeContentLocale(undefined)).toBeNull();
  });
});

describe('resolveOrgLanguages', () => {
  it('returns the enabled set, in sort order', async () => {
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'en', sort_order: 0 },
      { code: 'lo', sort_order: 1 },
      { code: 'ja', sort_order: 2, ui_fallback_code: 'lo' },
    ]));
    expect(r.base).toBe('lo');
    expect(r.entries.map((e) => e.code)).toEqual(['en', 'lo', 'ja']);
    expect(r.enabled.has('ja')).toBe(true);
  });

  it('drops a disabled language from `enabled` but keeps it in `all`', async () => {
    // The whole disable contract: hidden everywhere, still listed on the settings screen, and
    // its `entity_translation` rows untouched so re-enabling restores the tenant's work.
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'lo' },
      { code: 'th', enabled: false },
    ]));
    expect(r.enabled.has('th')).toBe(false);
    expect(r.entries.map((e) => e.code)).not.toContain('th');
    expect(r.all.map((e) => e.code)).toContain('th');
  });

  it('keeps the base language available even when its row says disabled', async () => {
    // Every other locale falls back to the base, so an org without it would render an editor
    // with no source column. The service refuses to disable it; this is the second net.
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'lo', enabled: false },
      { code: 'en' },
    ]));
    expect(r.enabled.has('lo')).toBe(true);
  });

  it('synthesises the base row when it is missing entirely', async () => {
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [{ code: 'en' }]));
    expect(r.entries.map((e) => e.code)).toContain('lo');
    expect(r.base).toBe('lo');
  });

  it('a language with its own bundle renders in itself, never in a fallback', async () => {
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'th', ui_fallback_code: 'en' },
    ]));
    expect(r.entries.find((e) => e.code === 'th')?.ui_fallback_code).toBe('th');
  });

  it('a content-only language uses the org fallback, and English when it has none', async () => {
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'km', ui_fallback_code: 'lo' },
      { code: 'zh-Hant', ui_fallback_code: null },
    ]));
    expect(r.entries.find((e) => e.code === 'km')?.ui_fallback_code).toBe('lo');
    expect(r.entries.find((e) => e.code === 'zh-Hant')?.ui_fallback_code).toBe('en');
  });

  it('skips a row whose code has left the catalog rather than half-describing it', async () => {
    // No endonym, no Intl tag, no direction — rendering it would be worse than omitting it.
    const r = await resolveOrgLanguages(ORG, undefined, source('lo', [
      { code: 'lo' },
      { code: 'xx' },
    ]));
    expect(r.all.map((e) => e.code)).not.toContain('xx');
  });

  it('degrades to the platform default when the org cannot be read at all', async () => {
    // Failing open matters here: the alternative is a catalog list that renders no language
    // tabs because a transient DB error swallowed the language set.
    const r = await resolveOrgLanguages(ORG, undefined, { async load() { return null; } });
    expect(r.base).toBe('en');
    expect(r.entries.map((e) => e.code)).toEqual(['en']);
  });

  it('caches, and `clearOrgLanguagesCache` is what makes a settings change visible', async () => {
    let calls = 0;
    const counting: OrgLanguagesSource = {
      async load() {
        calls += 1;
        return {
          base: 'lo',
          rows: [{ code: 'lo', enabled: true, ui_enabled: true, ui_fallback_code: null, sort_order: 0 }],
        };
      },
    };
    await resolveOrgLanguages(ORG, undefined, counting);
    await resolveOrgLanguages(ORG, undefined, counting);
    expect(calls).toBe(1);

    clearOrgLanguagesCache(ORG);
    await resolveOrgLanguages(ORG, undefined, counting);
    expect(calls).toBe(2);
  });
});

describe('catalogEntry', () => {
  it('carries the endonym and Intl tag a client needs to render a language', () => {
    const ja = catalogEntry('ja');
    expect(ja?.native_name).toBe('日本語');
    expect(ja?.intl_tag).toBe('ja-JP');
    expect(ja?.has_ui_bundle).toBe(true);
  });
});
