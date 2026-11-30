import type { Request } from 'express';
import {
  PLATFORM_DEFAULT_LOCALE,
  normalizeContentLocale,
  type ContentLocale,
} from '@/common/locale/locales';
import { clearOrgLanguagesCache, resolveOrgLanguages } from '@/common/locale/org-languages';

/**
 * Which language an organization AUTHORS its catalog in — the value a translation falls
 * back to when a locale was left blank.
 *
 * Deliberately NOT the four-tier chain `infra/notify/locale.ts` walks. Mail asks "what
 * language does this PERSON read", so it starts from their preferences; this asks "what
 * language is this TENANT'S DATA written in", which is a property of the org and of
 * nothing else. A Thai-speaking manager at a Lao café still authors in Lao.
 *
 * The base locale is one field of `resolveOrgLanguages()`, and this is the narrow accessor for
 * the many callers that want only that field. It keeps the free path below, which the full
 * resolver cannot: `loadUserOrg` already put the whole `Organization` row on `req.authContext`,
 * so on an authenticated request the base costs nothing at all, while the language LIST is a
 * relation that row does not carry.
 */

/**
 * @deprecated Kept so existing imports keep compiling. The source seam now lives on
 * `resolveOrgLanguages` as `OrgLanguagesSource`, which covers the base locale too.
 */
export interface ContentBaseSource {
  orgBaseLocale(organizationId: bigint): Promise<string | null>;
}

/** @deprecated See `ContentBaseSource`. Prefer `prismaOrgLanguagesSource`. */
export const prismaContentBaseSource: ContentBaseSource = {
  async orgBaseLocale(organizationId) {
    return (await resolveOrgLanguages(organizationId)).base;
  },
};

/**
 * ONE cache for both the base locale and the language list — they come from the same row and
 * the same read, and two caches would let them disagree for up to a TTL. This name is retained
 * because `base-locale.ts` is where callers already look for it.
 */
export function clearContentBaseCache(organizationId?: bigint): void {
  clearOrgLanguagesCache(organizationId);
}

/**
 * The org's authoring language. Never throws and never returns null — an unreadable or
 * unrecognised value degrades to `PLATFORM_DEFAULT_LOCALE` rather than failing the read.
 *
 * `req` is optional so services that already hold an org row (imports, seeds, jobs) can
 * call this without inventing one.
 */
export async function resolveContentBase(
  organizationId: bigint,
  req?: Request,
  source?: ContentBaseSource,
): Promise<ContentLocale> {
  // Free path: the request already loaded this exact org.
  const loaded = req?.authContext?.organization;
  if (loaded && loaded.id === organizationId) {
    return normalizeContentLocale(loaded.content_base_locale) ?? PLATFORM_DEFAULT_LOCALE;
  }

  if (source) {
    return normalizeContentLocale(await source.orgBaseLocale(organizationId)) ?? PLATFORM_DEFAULT_LOCALE;
  }

  return (await resolveOrgLanguages(organizationId)).base;
}
