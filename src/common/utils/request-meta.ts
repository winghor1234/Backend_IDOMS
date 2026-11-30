import { createHash } from 'node:crypto';
import type { Request } from 'express';
import { z } from 'zod';
import { describeIp, readGeoHeaders } from '@/common/utils/network';
import { applyClientHints, deviceLabel, parseUserAgent } from '@/common/utils/user-agent';

/**
 * Everything we know about the caller's device at the moment of a request, assembled
 * once and handed to whatever writes a Session (or an audit row).
 *
 * Two tiers, deliberately kept distinguishable all the way to the UI:
 *   - SERVER-derived (ip, user agent, client hints, proxy geo) — trustworthy.
 *   - CLIENT-reported (`X-Client-App`, `X-Client-Info`) — a convenience the SPA offers
 *     so a session can say "Admin portal, 1280×800, Asia/Vientiane". Anyone can forge
 *     it; nothing security-relevant may branch on it.
 */

/**
 * Apps allowed to name themselves. An unknown value is dropped, not stored.
 *
 * ⚠ NEVER REMOVE AN ENTRY. A dropped name is stored as `client_app: null`, and there is no way
 * back — you cannot backfill a value that was never written. That is also why a new app has to
 * land HERE, and be deployed, BEFORE the client that sends it: ship them the other way round and
 * every session opened in between is permanently unlabelled.
 *
 * `nafri-portal` is the admin portal since the NAFRI rename; the `hankha-*` ids are the names
 * these apps sent before it, are carried by historical `Session` rows, and stay for good.
 *
 * `hankha-storefront` predates the dine-in/storefront split and is carried by historical
 * `Session` rows, so it stays for good. It now also names the NEW public storefront, which is
 * correct under the post-split naming — and harmless in practice, because that app has no
 * sign-in and therefore creates no sessions.
 *
 * Kept in sync BY HAND with `CLIENT_APP_LABELS` in `device-view.ts`; there is no shared
 * constant. Add to both or the app's sessions render as a raw slug.
 */
export const CLIENT_APPS = [
  'nafri-portal',
  'hankha-vendor-portal',
  'hankha-admin-platform',
  'hankha-pos-terminal',
  'hankha-storefront',
  'hankha-dine-in',
  'hankha-kds',
] as const;
export type ClientApp = (typeof CLIENT_APPS)[number];

/** How a session came into existence — shown as "Signed in with…". */
export const LOGIN_METHODS = [
  'PASSWORD',
  'MFA_TOTP',
  'RECOVERY_CODE',
  'INVITE',
  'REGISTER',
  'PLATFORM',
  // Biometric sign-in with a registered platform authenticator (Face ID / Touch ID /
  // Windows Hello). Recorded distinctly from PASSWORD so sign-in history stays honest
  // about how a session was actually opened.
  'WEBAUTHN',
] as const;
export type LoginMethod = (typeof LOGIN_METHODS)[number];

/** Why a session ended — shown in sign-in history. */
export const REVOKE_REASONS = [
  'USER', // signed out from the sessions list
  'USER_OTHERS', // caught by "sign out others"
  'PASSWORD_CHANGE',
  'EMAIL_CHANGE', // verifyEmailChange — every session dies, not just "other" ones
  'LOGOUT',
  'LOGOUT_ALL',
  'ADMIN',
  'EXPIRED',
] as const;
export type RevokeReason = (typeof REVOKE_REASONS)[number];

/**
 * `X-Client-Info` payload — base64url'd JSON, every field optional. Unknown keys are
 * stripped and over-long strings are cut rather than rejected: a malformed header must
 * never cost someone a sign-in.
 */
const clientInfoSchema = z
  .object({
    version: z.string().max(32).optional(),
    locale: z.string().max(16).optional(),
    languages: z.array(z.string().max(16)).max(8).optional(),
    timezone: z.string().max(64).optional(),
    timezone_offset: z.number().int().min(-900).max(900).optional(),
    screen: z.string().max(24).optional(),
    viewport: z.string().max(24).optional(),
    platform: z.string().max(48).optional(),
    platform_version: z.string().max(32).optional(),
    model: z.string().max(64).optional(),
    arch: z.string().max(24).optional(),
    browser_version: z.string().max(32).optional(),
    cores: z.number().int().min(0).max(1024).optional(),
    memory_gb: z.number().min(0).max(1024).optional(),
    touch: z.boolean().optional(),
    display_mode: z.enum(['browser', 'standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay']).optional(),
    color_scheme: z.enum(['light', 'dark']).optional(),
    network: z.string().max(16).optional(), // navigator.connection.effectiveType
  })
  .strip();

export type ClientInfo = z.infer<typeof clientInfoSchema>;

/** A forged header must not become a storage-cost vector. */
const MAX_CLIENT_INFO_HEADER = 4096;

export interface RequestMeta {
  ipAddress: string | null;
  ipVersion: string | null;
  networkType: string | null;
  countryCode: string | null;
  region: string | null;
  city: string | null;
  userAgent: string | null;
  /** "Chrome 141 on macOS 15" — precomputed so list endpoints stay a plain SELECT. */
  deviceLabel: string | null;
  browserName: string | null;
  browserVersion: string | null;
  osName: string | null;
  osVersion: string | null;
  engineName: string | null;
  deviceType: string | null;
  deviceModel: string | null;
  deviceFingerprint: string | null;
  clientApp: string | null;
  clientVersion: string | null;
  clientLocale: string | null;
  clientTimezone: string | null;
  clientScreen: string | null;
  clientInfo: ClientInfo | null;
}

function headerOf(req: Request, name: string): string | null {
  const v = req.get(name);
  const trimmed = v?.trim();
  return trimmed ? trimmed : null;
}

/** Decode `X-Client-Info`; any failure (bad base64, bad JSON, bad shape) yields null. */
export function parseClientInfoHeader(raw: string | null | undefined): ClientInfo | null {
  if (!raw || raw.length > MAX_CLIENT_INFO_HEADER) return null;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    if (!json.trim().startsWith('{')) return null;
    const parsed = clientInfoSchema.safeParse(JSON.parse(json));
    if (!parsed.success) return null;
    return Object.keys(parsed.data).length > 0 ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * A stable-ish id for "the same device", used to spot a session that has moved to a
 * different machine. Built only from things that survive a browser restart — never
 * the IP, which changes every time someone walks to a different café.
 */
function fingerprint(userAgent: string | null, info: ClientInfo | null): string | null {
  const parts = [userAgent, info?.platform, info?.model, info?.screen, info?.timezone, info?.cores];
  if (!parts.some(Boolean)) return null;
  return createHash('sha256').update(parts.map((p) => p ?? '').join('|')).digest('hex').slice(0, 32);
}

/** Only a known app name is honoured; anything else is treated as unset. */
function clientApp(raw: string | null): ClientApp | null {
  return (CLIENT_APPS as readonly string[]).includes(raw ?? '') ? (raw as ClientApp) : null;
}

/**
 * Read every device signal off one request. Pure with respect to the request — no DB,
 * no throw: a request with no headers at all yields an all-null meta.
 */
export function requestMeta(req: Request): RequestMeta {
  const userAgent = headerOf(req, 'user-agent');
  const info = parseClientInfoHeader(headerOf(req, 'x-client-info'));

  let device = applyClientHints(parseUserAgent(userAgent), {
    ua: headerOf(req, 'sec-ch-ua'),
    mobile: headerOf(req, 'sec-ch-ua-mobile'),
    platform: headerOf(req, 'sec-ch-ua-platform'),
    platformVersion: headerOf(req, 'sec-ch-ua-platform-version'),
    model: headerOf(req, 'sec-ch-ua-model'),
    fullVersionList: headerOf(req, 'sec-ch-ua-full-version-list'),
  });

  // The SPA's `userAgentData.getHighEntropyValues()` is the SAME data the browser would
  // send as high-entropy hints, minus the cross-origin `Accept-CH` dance our split-origin
  // dev/prod setup makes unreliable. So it fills gaps — it never overwrites a header.
  if (info) {
    device = {
      ...device,
      os_name: device.os_name ?? info.platform ?? null,
      os_version: device.os_version ?? info.platform_version ?? null,
      device_model: device.device_model ?? info.model ?? null,
      browser_version: device.browser_version ?? info.browser_version ?? null,
    };
  }

  const net = describeIp(req.ip);
  // `?? {}` because this is also called with hand-built request stubs (tests, and the
  // out-of-request audit path), and the contract above promises no throw for a request
  // carrying no headers at all.
  const geo = readGeoHeaders(req.headers ?? {});

  return {
    ipAddress: net.ip_address,
    ipVersion: net.ip_version,
    networkType: net.network_type,
    countryCode: geo.country_code,
    region: geo.region,
    city: geo.city,
    userAgent,
    deviceLabel: userAgent ? deviceLabel(device) : null,
    browserName: device.browser_name,
    browserVersion: device.browser_version,
    osName: device.os_name,
    osVersion: device.os_version,
    engineName: device.engine_name,
    deviceType: device.device_type,
    deviceModel: device.device_model,
    deviceFingerprint: fingerprint(userAgent, info),
    clientApp: clientApp(headerOf(req, 'x-client-app')),
    clientVersion: info?.version ?? null,
    clientLocale: info?.locale ?? null,
    clientTimezone: info?.timezone ?? null,
    clientScreen: info?.screen ?? null,
    clientInfo: info,
  };
}
