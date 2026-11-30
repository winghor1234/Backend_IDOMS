import type { Request } from 'express';
import { catalogEntry, type LanguageCatalogEntry, uiBundleCodes } from '@/common/locale/catalog';
import {
  PLATFORM_DEFAULT_LOCALE,
  normalizeContentLocale,
  type ContentLocale,
} from '@/common/locale/locales';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma';

/**
 * Which CONTENT languages one organization publishes in, resolved once per request and cached.
 *
 * The counterpart to `UI_LOCALES`: that tuple says which languages WE ship strings for, this
 * says which languages a TENANT'S OWN catalog text exists in. They are independent — a Lao
 * cafe can publish Japanese dish names while the chrome renders in Lao — and conflating them
 * is the mistake this split exists to prevent.
 *
 * Deliberately NOT the four-tier chain `infra/notify/locale.ts` walks. Mail asks "what language
 * does this PERSON read", so it starts from their preferences; this asks "what languages is
 * this TENANT'S DATA written in", which is a property of the org and of nothing else.
 */

/** One language as it reaches the wire — catalog facts plus this org's settings for it. */
export interface LanguageInfo extends LanguageCatalogEntry {
  /** CONTENT — may the catalog be authored in this language. */
  enabled: boolean;
  /**
   * INTERFACE — is this language offered in the apps' language picker.
   *
   * Already masked with `has_ui_bundle`, so a consumer never has to re-check: the frontends
   * cannot render chrome in a language they ship no strings for, and a stray `true` in the
   * database is inert rather than wrong.
   */
  ui_enabled: boolean;
  /**
   * Which UI locale renders the chrome for this language. Always populated on the way out:
   * a language that ships its own bundle maps to itself, everything else to the org's choice,
   * and `PLATFORM_DEFAULT_LOCALE` when the org never chose. Clients never handle a null.
   */
  ui_fallback_code: string;
  sort_order: number;
}

export interface OrgLanguages {
  /** `Organization.content_base_locale` — the language the entity's own columns are written in. */
  base: ContentLocale;
  /** Enabled codes only. The membership test for "may content resolve to this locale". */
  enabled: ReadonlySet<string>;
  /** Enabled entries, in `sort_order`. What translation tabs and content pickers render. */
  entries: LanguageInfo[];
  /**
   * Interface entries, in `sort_order` — what a UI language switcher renders.
   *
   * DERIVED FROM `all`, NOT FROM `entries`. Interface-on with content-off is the headline
   * configuration this field exists for (English chrome over Lao-only content), and `entries`
   * would not contain that language. Never empty — see `failOpenUiEntry`.
   */
  ui_entries: LanguageInfo[];
  /** Every row including disabled ones — the settings screen, and nothing else. */
  all: LanguageInfo[];
}

export interface OrgLanguagesSource {
  load(organizationId: bigint): Promise<{ base: string | null; rows: LanguageRow[] } | null>;
}

interface LanguageRow {
  code: string;
  enabled: boolean;
  ui_enabled: boolean;
  ui_fallback_code: string | null;
  sort_order: number;
}

/**
 * The seven the frontends ship bundles for. Hoisted once: `catalog.ts` imports only
 * `common/geo/countries`, which imports nothing, so this is safe at module-eval time.
 */
const BUNDLE_CODES: readonly string[] = uiBundleCodes();

export const prismaOrgLanguagesSource: OrgLanguagesSource = {
  async load(organizationId) {
    try {
      // There are no per-org language rows in this system (OrganizationLanguage was removed), so
      // only the base locale is read; `build()` adds the shipped UI languages on its own.
      const org = await prisma.organization.findUnique({
        where: { id: organizationId },
        select: { content_base_locale: true },
      });
      if (!org) return null;
      return { base: org.content_base_locale, rows: [] };
    } catch (err) {
      // Best-effort, like every read in the mail resolver: a wrong language is recoverable,
      // a 500 on the catalog list is not.
      logger.warn({ err, organizationId }, 'content: could not read organization languages');
      return null;
    }
  },
};

/**
 * Cache. Authenticated routes reach this too — unlike the base locale, the language LIST is
 * not on `req.authContext.organization`, so there is no free path to take. One query per org
 * per minute is the cost, and it is bounded: every request of the same org shares the entry.
 *
 * A language set changes approximately never, so a short TTL is generous. Writes call
 * `clearOrgLanguagesCache` so a settings change is visible immediately in the process that
 * made it; other replicas converge within the TTL.
 */
const CACHE_TTL_MS = 60_000;
const MAX_CACHE_ENTRIES = 5_000;
const cache = new Map<string, { value: OrgLanguages; expiresAt: number }>();

export function clearOrgLanguagesCache(organizationId?: bigint): void {
  if (organizationId === undefined) cache.clear();
  else cache.delete(String(organizationId));
}

/**
 * Never throws and never returns an empty set — an unreadable org, or one whose backfill
 * somehow missed it, degrades to the five we ship rather than to a catalog with no language
 * tabs at all. Failing open here is right: the alternative is an editor that renders nothing.
 */
export async function resolveOrgLanguages(
  organizationId: bigint,
  _req?: Request,
  source: OrgLanguagesSource = prismaOrgLanguagesSource,
): Promise<OrgLanguages> {
  const key = String(organizationId);
  const hit = cache.get(key);
  if (hit && hit.expiresAt > Date.now()) return hit.value;

  const loaded = await source.load(organizationId);
  const value = build(loaded);

  if (cache.size >= MAX_CACHE_ENTRIES) cache.clear();
  cache.set(key, { value, expiresAt: Date.now() + CACHE_TTL_MS });
  return value;
}

function build(loaded: { base: string | null; rows: LanguageRow[] } | null): OrgLanguages {
  const base = normalizeContentLocale(loaded?.base) ?? PLATFORM_DEFAULT_LOCALE;
  const rows = loaded?.rows ?? [];

  const all: LanguageInfo[] = [];
  for (const row of rows) {
    const entry = catalogEntry(row.code);
    // A code that left the catalog (an entry removed in a later build) is skipped rather than
    // synthesised: we would have no native name, no Intl tag and no direction for it, and a
    // half-described language renders worse than an absent one.
    if (!entry) continue;
    all.push({
      ...entry,
      enabled: row.enabled,
      // Masked HERE, once, so no consumer downstream has to re-check `has_ui_bundle`.
      ui_enabled: row.ui_enabled && entry.has_ui_bundle,
      ui_fallback_code: resolveFallback(entry, row.ui_fallback_code),
      sort_order: row.sort_order,
    });
  }

  // The base language is always available even if its row is missing or was disabled behind
  // the service guards. Every other locale falls back to it, so an editor without it would
  // have no column to show as the source.
  //
  // MUST RUN BEFORE THE BUNDLE SYNTHESIS BELOW. A base that ships a bundle (`lo`, the common
  // case) would otherwise be synthesised there as `enabled: false` and lose its own column.
  if (!all.some((l) => l.code === base)) {
    const entry = catalogEntry(base);
    if (entry) {
      all.unshift({
        ...entry,
        enabled: true,
        ui_enabled: entry.has_ui_bundle,
        ui_fallback_code: resolveFallback(entry, null),
        sort_order: -1,
      });
    }
  }

  // The seven the apps ship an interface for are available to every org whether or not a row
  // exists — the app IS translated into them, so hiding them behind a settings row nobody
  // clicked would be a lie. Synthesised rather than backfilled, so a new org is correct for
  // free and no migration has to touch tenant data.
  //
  // `enabled: false` is deliberate: interface availability is a fact about the build, but a
  // CONTENT language is a commitment the owner makes. Defaulting these on would hand every
  // tenant seven translation columns they never asked to fill.
  let next = all.reduce((m, l) => Math.max(m, l.sort_order), -1) + 1;
  for (const code of BUNDLE_CODES) {
    if (all.some((l) => l.code === code)) continue;
    const entry = catalogEntry(code);
    if (!entry) continue;
    all.push({
      ...entry,
      enabled: false,
      ui_enabled: true,
      ui_fallback_code: entry.code,
      sort_order: next++,
    });
  }

  all.sort((a, b) => a.sort_order - b.sort_order || a.code.localeCompare(b.code));

  const entries = all.filter((l) => l.enabled || l.code === base);
  const ui_entries = all.filter((l) => l.ui_enabled);
  if (ui_entries.length === 0) ui_entries.push(failOpenUiEntry(all, base));

  return {
    base,
    enabled: new Set(entries.map((l) => l.code)),
    entries,
    ui_entries,
    all,
  };
}

/**
 * An empty language switcher is unusable, so `ui_entries` is never empty.
 *
 * Reachable only when all seven have a row explicitly switched off — the service refuses to
 * create that state, so this is the net under a hand-edited database, not a routine path.
 *
 * The override lives ONLY in `ui_entries`, never written back into `all`. That mirrors how a
 * disabled base row is handled: the settings screen must keep showing what is stored, or the
 * owner sees a switch that disagrees with itself.
 */
function failOpenUiEntry(all: LanguageInfo[], base: string): LanguageInfo {
  const target = all.find((l) => l.code === base)?.ui_fallback_code ?? PLATFORM_DEFAULT_LOCALE;
  // Re-check the bundle rather than trusting the fallback: `resolveFallback` runs the stored
  // value through `normalizeContentLocale`, which accepts ANY catalog code, and falling open
  // onto a bundle-less language would render raw i18n keys.
  const entry = catalogEntry(target);
  const chosen = entry?.has_ui_bundle ? entry : catalogEntry(PLATFORM_DEFAULT_LOCALE);
  if (!chosen) throw new Error('locale catalog is missing the platform default');

  const existing = all.find((l) => l.code === chosen.code);
  if (existing) return { ...existing, ui_enabled: true };
  return {
    ...chosen,
    enabled: false,
    ui_enabled: true,
    ui_fallback_code: chosen.code,
    sort_order: 9_999,
  };
}

/** A language that ships its own bundle renders in itself; everything else uses the org's
 * choice, or the platform default when it has none. */
function resolveFallback(entry: LanguageCatalogEntry, configured: string | null): string {
  if (entry.has_ui_bundle) return entry.code;
  return normalizeContentLocale(configured) ?? PLATFORM_DEFAULT_LOCALE;
}
