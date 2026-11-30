/**
 * Slugs an organization may not hold, because an organization slug can be served from the ROOT
 * of a host (`https://{host}/{org.slug}`). That makes every top-level path a shared namespace: an
 * org that took the slug `assets` would shadow the static files, and one that took `login` would
 * shadow the sign-in page.
 *
 * Two groups, and the reason each is here matters when adding to the list:
 *
 *  1. **Paths nginx serves as files.** `try_files $uri $uri/ /index.html` means a real file wins
 *     over the SPA, so an org slug matching one of these can never resolve at all.
 *  2. **Headroom.** Words a marketing or auth surface would want later. Reserving them costs
 *     nothing now; reclaiming one after an org has printed it on a sign costs a redirect
 *     forever. Root-level tenancy is a one-way door — this is the only cheap moment.
 */
export const RESERVED_ORG_SLUGS: ReadonlySet<string> = new Set([
  // 1 — static asset paths
  'assets',
  'fonts',
  'uploads',
  'icon.svg',
  'sw.js',
  'robots.txt',
  'manifest.json',
  'manifest.webmanifest',
  // 2 — headroom
  'about',
  'account',
  'admin',
  'api',
  'app',
  'auth',
  'blog',
  'contact',
  'dashboard',
  'docs',
  'help',
  'legal',
  'login',
  'logout',
  'new',
  'press',
  'pricing',
  'privacy',
  'search',
  'settings',
  'signin',
  'signup',
  'status',
  'support',
  'terms',
  'vendor',
  'www',
]);

/**
 * True when a slug cannot be handed to an organization.
 *
 * Also rejects the `favicon…` / `apple-touch-icon…` families by prefix rather than listing every
 * generated size — `@vite-pwa/assets-generator` emits new ones on its own schedule, and an
 * enumerated list would silently fall behind the files actually sitting in `dist/`.
 */
export function isReservedOrgSlug(slug: string): boolean {
  const value = slug.trim().toLowerCase();
  if (!value) return true;
  if (RESERVED_ORG_SLUGS.has(value)) return true;
  return value.startsWith('favicon') || value.startsWith('apple-touch-icon');
}
