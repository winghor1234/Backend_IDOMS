/**
 * "Who was at the keyboard, on what, from where" — the read-time presentation layer
 * shared by every surface that shows request provenance (`/me/security/sessions` and
 * `/system/activity`).
 *
 * It lives in `common/` rather than in either feature because the two must spell the
 * same machine identically: a device that reads "Chrome 141 on macOS 15" in the
 * sessions list and "Unknown client" in the activity log looks like two devices.
 *
 * Everything here is DERIVED. Device and network facts are total functions of the
 * stored `user_agent` and IP, so a row written before the parsed columns existed comes
 * out just as legible as one written today — which is the whole point: `audit_log` is
 * append-only, so a backfill is not available and read-time derivation is the only way
 * history gets better.
 */

import { describeIp } from './network';
import { deviceLabel, parseUserAgent, type ParsedUserAgent } from './user-agent';

/** Plain words for a network class — "::1" means nothing to the person reading it. */
export const NETWORK_LABELS: Record<string, string> = {
  LOOPBACK: 'This device',
  PRIVATE: 'Local network',
  PUBLIC: 'Public internet',
};

/**
 * The SPAs, spelled the way a person reads them.
 *
 * ⚠ NEVER REMOVE AN ENTRY — these are read against HISTORICAL rows. `hankha-storefront` is
 * carried by every session opened before the dine-in/storefront split and must keep a label
 * forever, or those devices render as a raw slug in "Active sessions".
 *
 * One consequence worth knowing: a pre-split row saying `hankha-storefront` was in fact the QR
 * dine-in app, and now reads as "Storefront". Harmless, and the only alternative is a dated
 * one-shot `UPDATE session SET client_app = 'hankha-dine-in' WHERE created_at < <split>`.
 *
 * Kept in sync BY HAND with `CLIENT_APPS` in `request-meta.ts` — there is no shared constant.
 */
export const CLIENT_APP_LABELS: Record<string, string> = {
  'nafri-portal': 'Admin portal',
  'hankha-vendor-portal': 'Admin portal',
  'hankha-admin-platform': 'Platform console',
  'hankha-pos-terminal': 'POS terminal',
  'hankha-storefront': 'Storefront',
  'hankha-dine-in': 'Dine-in',
  'hankha-kds': 'Kitchen display',
};

/**
 * Whatever the row happens to store about the device.
 *
 * Every field is optional because the two callers store different subsets: `Session`
 * has the full parsed set from sign-in, `AuditLog` has only the raw UA plus (after the
 * device/geo migration) a label and a type.
 */
export interface DeviceSource {
  user_agent?: string | null;
  /**
   * A label computed at WRITE time, with the Sec-CH-UA client hints in hand. It always
   * wins: the hints are gone by the time anyone reads the row back, so a stored label
   * is strictly better information than anything we can re-derive.
   */
  device_label?: string | null;
  device_type?: string | null;
  browser_name?: string | null;
  browser_version?: string | null;
  os_name?: string | null;
  os_version?: string | null;
  engine_name?: string | null;
  device_model?: string | null;
}

export interface DeviceView {
  /** "Chrome 141 on macOS 15", or null when the row carries nothing to build one from. */
  label: string | null;
  type: string | null; // desktop | mobile | tablet | tv | bot | unknown
  browser: string | null;
  browser_version: string | null;
  os: string | null;
  os_version: string | null;
  engine: string | null;
  model: string | null;
  is_bot: boolean;
  user_agent: string | null;
}

export interface NetworkSource {
  ip?: string | null;
  ip_version?: string | null;
  network_type?: string | null;
  country_code?: string | null;
  region?: string | null;
  city?: string | null;
}

export interface NetworkView {
  ip_address: string | null;
  ip_version: string | null;
  type: string | null; // LOOPBACK | PRIVATE | PUBLIC
  label: string;
  country_code: string | null;
  region: string | null;
  city: string | null;
  /** "Vientiane, LA" when the edge resolved geo, else null — never invented. */
  location: string | null;
}

export interface ClientView {
  app: string | null;
  app_label: string | null;
  version: string | null;
}

/** "Vientiane, LA" / "LA" / null — assembled only from what the edge actually resolved. */
export function locationLabel(src: {
  city?: string | null;
  region?: string | null;
  country_code?: string | null;
}): string | null {
  const parts = [src.city, src.region, src.country_code].filter((p): p is string => !!p);
  return parts.length ? [...new Set(parts)].join(', ') : null;
}

/**
 * The one line a list row shows. Stored label first, then the stored parsed columns,
 * then the raw UA parsed on the spot. `null` rather than "Unknown" when there is
 * genuinely nothing — an honest blank beats a fake fact, and callers that need a
 * placeholder can supply their own.
 */
function labelOf(src: DeviceSource, parsed: ParsedUserAgent | null): string | null {
  if (src.device_label) return src.device_label;
  const browser = [src.browser_name, src.browser_version].filter(Boolean).join(' ');
  const os = [src.os_name, src.os_version].filter(Boolean).join(' ');
  const platform = src.device_model ?? os;
  if (browser && platform) return `${browser} on ${platform}`;
  if (parsed) return deviceLabel(parsed);
  return browser || platform || null;
}

export function deviceViewOf(src: DeviceSource): DeviceView {
  // Parsed only when the stored columns can't answer on their own — the regex sweep is
  // cheap but not free, and a list page calls this once per row.
  const parsed = src.user_agent ? parseUserAgent(src.user_agent) : null;
  return {
    label: labelOf(src, parsed),
    type: src.device_type ?? parsed?.device_type ?? null,
    browser: src.browser_name ?? parsed?.browser_name ?? null,
    browser_version: src.browser_version ?? parsed?.browser_version ?? null,
    os: src.os_name ?? parsed?.os_name ?? null,
    os_version: src.os_version ?? parsed?.os_version ?? null,
    engine: src.engine_name ?? parsed?.engine_name ?? null,
    model: src.device_model ?? parsed?.device_model ?? null,
    is_bot: parsed?.is_bot ?? false,
    user_agent: src.user_agent ?? null,
  };
}

/**
 * Network facts, re-derived when the columns are empty. Rows written before those
 * columns existed hold a raw `::1` and no classification at all — running them back
 * through the same normalizer is what stops a list showing "::1 · Unknown network"
 * beside "127.0.0.1 · This device" for the very same machine.
 */
export function networkViewOf(src: NetworkSource): NetworkView {
  const derived = describeIp(src.ip);
  const type = src.network_type ?? derived.network_type;
  return {
    ip_address: derived.ip_address,
    ip_version: src.ip_version ?? derived.ip_version,
    type,
    label: (type && NETWORK_LABELS[type]) ?? 'Unknown network',
    country_code: src.country_code ?? null,
    region: src.region ?? null,
    city: src.city ?? null,
    location: locationLabel(src),
  };
}

export function clientViewOf(src: { client_app?: string | null; client_version?: string | null }): ClientView {
  const app = src.client_app ?? null;
  return {
    app,
    app_label: app ? (CLIENT_APP_LABELS[app] ?? app) : null,
    version: src.client_version ?? null,
  };
}
