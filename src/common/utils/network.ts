/**
 * Client-network facts for the session/audit trail: a normalized IP plus the two
 * things a user actually needs to judge a row — is this address IPv4 or IPv6, and is
 * it the loopback / the office LAN / the open internet.
 *
 * `req.ip` under `trust proxy` hands back whatever the socket or `X-Forwarded-For`
 * says, which in practice means IPv6-mapped IPv4 (`::ffff:203.0.113.9`), a bare `::1`
 * on localhost, and a zone id on some link-local addresses. Those all render as
 * gibberish in a UI, so normalization happens once, here.
 */

export type IpVersion = 'IPV4' | 'IPV6';
export type NetworkType = 'LOOPBACK' | 'PRIVATE' | 'PUBLIC';

export interface NetworkInfo {
  ip_address: string | null;
  ip_version: IpVersion | null;
  network_type: NetworkType | null;
}

/** Geo, when (and only when) the edge proxy/CDN resolved it for us. */
export interface GeoInfo {
  country_code: string | null;
  region: string | null;
  city: string | null;
}

const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

/**
 * Strip the IPv6-mapped IPv4 prefix and any `%eth0`-style zone id, and collapse the
 * IPv6 loopback to its IPv4 spelling — `::1` is technically correct and universally
 * unhelpful to read in a list of "your devices".
 */
export function normalizeIp(raw: string | null | undefined): string | null {
  let ip = raw?.trim();
  if (!ip) return null;
  ip = ip.split('%')[0] ?? ip; // zone id
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped?.[1]) return mapped[1];
  if (ip === '::1') return '127.0.0.1';
  return ip || null;
}

function ipVersion(ip: string): IpVersion {
  return ip.includes(':') ? 'IPV6' : 'IPV4';
}

/** RFC1918 / CGNAT / link-local for v4; ULA (fc00::/7) and link-local for v6. */
function classify(ip: string): NetworkType {
  const v4 = IPV4.exec(ip);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 127) return 'LOOPBACK';
    if (a === 10) return 'PRIVATE';
    if (a === 192 && b === 168) return 'PRIVATE';
    if (a === 172 && b >= 16 && b <= 31) return 'PRIVATE';
    if (a === 169 && b === 254) return 'PRIVATE'; // link-local
    if (a === 100 && b >= 64 && b <= 127) return 'PRIVATE'; // CGNAT
    return 'PUBLIC';
  }
  const lower = ip.toLowerCase();
  if (lower === '::1' || lower === '::') return 'LOOPBACK';
  if (/^f[cd]/.test(lower)) return 'PRIVATE'; // unique local
  if (/^fe[89ab]/.test(lower)) return 'PRIVATE'; // link-local
  return 'PUBLIC';
}

export function describeIp(raw: string | null | undefined): NetworkInfo {
  const ip = normalizeIp(raw);
  if (!ip) return { ip_address: null, ip_version: null, network_type: null };
  return { ip_address: ip, ip_version: ipVersion(ip), network_type: classify(ip) };
}

/** Case-insensitive single header read (Express lowercases, proxies do not always). */
function header(headers: Record<string, string | string[] | undefined>, name: string): string | null {
  const v = headers[name] ?? headers[name.toLowerCase()];
  const first = Array.isArray(v) ? v[0] : v;
  const trimmed = first?.trim();
  return trimmed ? trimmed : null;
}

/**
 * Read geo from the edge, never from a database we would have to ship and keep fresh:
 * Cloudflare (`CF-IPCountry`, `CF-IPCity`), and the `X-Geo-*` convention nginx/ALB
 * setups use with a GeoIP module. Absent all of them, geo stays null and the UI shows
 * the network type instead — an honest blank beats an invented city.
 */
export function readGeoHeaders(headers: Record<string, string | string[] | undefined>): GeoInfo {
  const country = header(headers, 'cf-ipcountry') ?? header(headers, 'x-geo-country') ?? header(headers, 'x-country-code');
  const region = header(headers, 'cf-region') ?? header(headers, 'x-geo-region');
  const city = header(headers, 'cf-ipcity') ?? header(headers, 'x-geo-city');
  const code = country && /^[a-z]{2}$/i.test(country) && country.toUpperCase() !== 'XX' ? country.toUpperCase() : null;
  return { country_code: code, region: region ?? null, city: city ?? null };
}
