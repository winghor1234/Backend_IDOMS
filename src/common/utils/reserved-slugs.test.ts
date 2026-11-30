import { isReservedOrgSlug } from '@/common/utils/reserved-slugs';

/**
 * These are not style rules. An org slug can be served from the ROOT of a host, so an org
 * holding one of these slugs shadows a real route — and because static segments outrank dynamic
 * ones, it is the ORG that disappears, silently.
 */
describe('isReservedOrgSlug', () => {
  it.each(['admin', 'api', 'login', 'www'])('reserves the route-like word %s', (slug) => {
    expect(isReservedOrgSlug(slug)).toBe(true);
  });

  it.each(['assets', 'fonts', 'uploads', 'sw.js', 'robots.txt'])(
    'reserves %s, which nginx serves as a file before the SPA ever sees it',
    (slug) => {
      expect(isReservedOrgSlug(slug)).toBe(true);
    },
  );

  it('reserves the generated icon families by PREFIX, not by enumerating every size', () => {
    expect(isReservedOrgSlug('favicon-48x48.png')).toBe(true);
    expect(isReservedOrgSlug('apple-touch-icon-180x180.png')).toBe(true);
  });

  it('is case- and whitespace-insensitive, because the wizard slugifies AFTER this check', () => {
    expect(isReservedOrgSlug('  Admin ')).toBe(true);
  });

  it('treats an empty slug as reserved rather than letting it address the apex', () => {
    expect(isReservedOrgSlug('')).toBe(true);
    expect(isReservedOrgSlug('   ')).toBe(true);
  });

  it('leaves an ordinary business name alone', () => {
    expect(isReservedOrgSlug('dok-champa')).toBe(false);
    expect(isReservedOrgSlug('saffron-coffee')).toBe(false);
  });
});
