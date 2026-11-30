/**
 * Zero-dependency User-Agent parsing for the "Active sessions" surface.
 *
 * The goal is RECOGNITION, not analytics: a user scanning their session list has to
 * be able to say "that's my iPad" or "that is not me". So we resolve the handful of
 * browsers/OSes that actually reach a back-office, and degrade to `null` — never
 * to a guess — for everything else. A wrong-but-confident "Safari on Windows" is
 * worse than "Unknown device", because the whole feature is a security signal.
 *
 * Modern Chromium freezes most of the UA string (Windows is always "10.0", macOS is
 * always "10_15_7"), so UA parsing alone under-reports versions. {@link applyClientHints}
 * layers the `Sec-CH-UA-*` request headers over the parse when the browser sends them,
 * and the SPA's own `X-Client-Info` (see request-meta) refines it further.
 */

export type DeviceType = 'desktop' | 'mobile' | 'tablet' | 'tv' | 'bot' | 'unknown';

export interface ParsedUserAgent {
  browser_name: string | null;
  browser_version: string | null;
  os_name: string | null;
  os_version: string | null;
  engine_name: string | null;
  device_type: DeviceType;
  device_model: string | null;
  is_bot: boolean;
}

/** Raw `Sec-CH-UA-*` header values, as received (quotes included). */
export interface ClientHints {
  ua?: string | null; // Sec-CH-UA: '"Chromium";v="141", "Google Chrome";v="141"'
  mobile?: string | null; // Sec-CH-UA-Mobile: '?1' | '?0'
  platform?: string | null; // Sec-CH-UA-Platform: '"macOS"'
  platformVersion?: string | null; // Sec-CH-UA-Platform-Version: '"15.5.0"'
  model?: string | null; // Sec-CH-UA-Model: '"Pixel 8"'
  fullVersionList?: string | null; // Sec-CH-UA-Full-Version-List
}

const UNKNOWN: ParsedUserAgent = {
  browser_name: null,
  browser_version: null,
  os_name: null,
  os_version: null,
  engine_name: null,
  device_type: 'unknown',
  device_model: null,
  is_bot: false,
};

/** First capture group of the first matching pattern, else null. */
function capture(ua: string, patterns: RegExp[]): string | null {
  for (const re of patterns) {
    const m = re.exec(ua);
    if (m?.[1]) return m[1];
  }
  return null;
}

/** "10_15_7" / "10-15-7" → "10.15.7"; trailing ".0"s are meaningful, so kept. */
function dotted(version: string | null): string | null {
  return version ? version.replace(/[_-]/g, '.') : null;
}

/** Keep only the leading `parts` segments: "141.0.7390.55" → "141" at parts=1. */
function trimVersion(version: string | null, parts: number): string | null {
  if (!version) return null;
  const seg = version.split('.').slice(0, parts).join('.');
  return seg || null;
}

// Order matters throughout: Edge/Opera/Brave UAs all contain "Chrome", and Chrome's
// contains "Safari". The first match wins, so the most specific token goes first.
const BROWSERS: Array<{ name: string; test: RegExp; version: RegExp[] }> = [
  { name: 'Edge', test: /edg(?:e|a|ios)?\//i, version: [/edg(?:e|a|ios)?\/([\d.]+)/i] },
  { name: 'Opera', test: /opr\/|opios\/|opera/i, version: [/(?:opr|opios)\/([\d.]+)/i, /opera[/ ]([\d.]+)/i] },
  { name: 'Vivaldi', test: /vivaldi\//i, version: [/vivaldi\/([\d.]+)/i] },
  { name: 'Brave', test: /brave\//i, version: [/brave\/([\d.]+)/i] },
  { name: 'Yandex Browser', test: /yabrowser\//i, version: [/yabrowser\/([\d.]+)/i] },
  { name: 'Samsung Internet', test: /samsungbrowser\//i, version: [/samsungbrowser\/([\d.]+)/i] },
  { name: 'Firefox', test: /firefox\/|fxios\//i, version: [/(?:firefox|fxios)\/([\d.]+)/i] },
  { name: 'Chrome', test: /chrome\/|crios\/|chromium\//i, version: [/(?:chrome|crios|chromium)\/([\d.]+)/i] },
  { name: 'Safari', test: /safari\//i, version: [/version\/([\d.]+)/i] },
];

/** Non-browser callers. Named so an API key used from a script is still recognizable. */
const API_CLIENTS: Array<{ name: string; test: RegExp; version: RegExp[] }> = [
  { name: 'curl', test: /^curl\//i, version: [/^curl\/([\d.]+)/i] },
  { name: 'Postman', test: /postmanruntime/i, version: [/postmanruntime\/([\d.]+)/i] },
  { name: 'Insomnia', test: /insomnia/i, version: [/insomnia\/([\d.]+)/i] },
  { name: 'HTTPie', test: /httpie/i, version: [/httpie\/([\d.]+)/i] },
  { name: 'Node.js', test: /node-fetch|undici|axios/i, version: [/(?:node-fetch|undici|axios)\/([\d.]+)/i] },
  { name: 'Python', test: /python-requests|python-httpx|aiohttp/i, version: [/\/([\d.]+)/i] },
  { name: 'OkHttp', test: /okhttp/i, version: [/okhttp\/([\d.]+)/i] },
  { name: 'Dart', test: /dart\//i, version: [/dart\/([\d.]+)/i] },
];

const BOT = /bot\b|crawler|spider|slurp|headlesschrome|puppeteer|playwright|lighthouse|monitoring|uptime|pingdom|curl\/|wget/i;

function detectEngine(ua: string): string | null {
  if (/gecko\//i.test(ua) && /firefox|fxios/i.test(ua)) return 'Gecko';
  if (/edg(?:e|a|ios)?\/|chrome\/|crios\/|chromium\//i.test(ua)) return 'Blink';
  if (/applewebkit/i.test(ua)) return 'WebKit';
  if (/trident/i.test(ua)) return 'Trident';
  return null;
}

function detectOs(ua: string): { name: string | null; version: string | null } {
  // iOS/iPadOS before macOS: an iPhone UA also contains "like Mac OS X".
  if (/iphone|ipad|ipod/i.test(ua)) {
    return { name: /ipad/i.test(ua) ? 'iPadOS' : 'iOS', version: dotted(capture(ua, [/os ([\d_]+) like mac/i])) };
  }
  if (/android/i.test(ua)) return { name: 'Android', version: capture(ua, [/android ([\d.]+)/i]) };
  if (/cros/i.test(ua)) return { name: 'ChromeOS', version: capture(ua, [/cros \w+ ([\d.]+)/i]) };
  if (/windows nt/i.test(ua)) {
    const nt = capture(ua, [/windows nt ([\d.]+)/i]);
    // Chromium reports NT 10.0 for both Windows 10 and 11 and never distinguishes them
    // without client hints, so we say so rather than picking one.
    const map: Record<string, string> = { '10.0': '10/11', '6.3': '8.1', '6.2': '8', '6.1': '7' };
    return { name: 'Windows', version: nt ? (map[nt] ?? nt) : null };
  }
  if (/mac os x|macintosh/i.test(ua)) {
    // Frozen at 10_15_7 by modern Chromium/Safari — treated as "unknown" so client
    // hints can fill in the real version instead of us printing a decade-old one.
    const raw = dotted(capture(ua, [/mac os x ([\d_.]+)/i]));
    return { name: 'macOS', version: raw === '10.15.7' ? null : raw };
  }
  if (/tizen|web0s|smart-?tv|appletv|crkey/i.test(ua)) return { name: 'TV', version: null };
  if (/linux/i.test(ua)) return { name: 'Linux', version: null };
  return { name: null, version: null };
}

function detectDeviceType(ua: string, os: string | null): DeviceType {
  if (BOT.test(ua)) return 'bot';
  if (/smart-?tv|appletv|crkey|web0s|hbbtv/i.test(ua)) return 'tv';
  if (/ipad|tablet|playbook|silk/i.test(ua) || (/android/i.test(ua) && !/mobile/i.test(ua))) return 'tablet';
  if (/mobile|iphone|ipod|phone|windows phone/i.test(ua)) return 'mobile';
  if (os === 'Android') return 'mobile';
  if (os) return 'desktop';
  return 'unknown';
}

/** Android puts the model in the device segment ("; Pixel 8 Build/…" or "; SM-G991B)"). */
function detectModel(ua: string, os: string | null): string | null {
  if (os === 'iOS') return 'iPhone';
  if (os === 'iPadOS') return 'iPad';
  if (os !== 'Android') return null;
  const m = /android[^;)]*;\s*([^;)]+?)(?:\s+build\/[^;)]*)?\s*[;)]/i.exec(ua);
  const model = m?.[1]?.trim();
  // "K" is the placeholder Chrome 110+ sends when the model is redacted.
  if (!model || model.length > 64 || /^k$/i.test(model) || /^wv$/i.test(model)) return null;
  return model;
}

/**
 * Best-effort parse. Returns all-null/`unknown` (never a guess) for an empty or
 * unrecognized UA — callers render that as "Unknown device".
 */
export function parseUserAgent(userAgent: string | null | undefined): ParsedUserAgent {
  const ua = (userAgent ?? '').trim();
  if (!ua) return { ...UNKNOWN };

  const os = detectOs(ua);
  const client = API_CLIENTS.find((c) => c.test.test(ua));
  if (client) {
    return {
      ...UNKNOWN,
      browser_name: client.name,
      browser_version: trimVersion(capture(ua, client.version), 3),
      os_name: os.name,
      os_version: os.version,
      device_type: BOT.test(ua) ? 'bot' : 'unknown',
      is_bot: BOT.test(ua),
    };
  }

  const browser = BROWSERS.find((b) => b.test.test(ua));
  return {
    browser_name: browser?.name ?? null,
    // Major version only: "Chrome 141" is what a person recognizes; the build number is noise.
    browser_version: browser ? trimVersion(capture(ua, browser.version), 1) : null,
    os_name: os.name,
    os_version: os.version,
    engine_name: detectEngine(ua),
    device_type: detectDeviceType(ua, os.name),
    device_model: detectModel(ua, os.name),
    is_bot: BOT.test(ua),
  };
}

/** `'"macOS"'` → `'macOS'`; empty/whitespace → null. */
function unquote(value: string | null | undefined): string | null {
  const v = value?.trim().replace(/^"|"$/g, '').trim();
  return v ? v : null;
}

/**
 * Pick the branded browser out of `Sec-CH-UA` / `Sec-CH-UA-Full-Version-List`, which
 * list every brand the browser claims plus a deliberately absurd decoy
 * (`"Not?A_Brand"`) that exists to break naive parsers. We drop the decoy and the
 * generic "Chromium" and take what's left — that's the real product name.
 */
function brandFromHint(list: string | null | undefined): { name: string; version: string | null } | null {
  if (!list) return null;
  const entries = [...list.matchAll(/"([^"]+)";\s*v="([^"]+)"/g)].map(([, name, version]) => ({
    name: name ?? '',
    version: version ?? null,
  }));
  const real = entries.find((e) => !/not.?a.?brand/i.test(e.name) && !/^chromium$/i.test(e.name));
  const fallback = entries.find((e) => !/not.?a.?brand/i.test(e.name));
  const picked = real ?? fallback;
  return picked ? { name: picked.name, version: picked.version } : null;
}

/**
 * Overlay `Sec-CH-UA-*` on a UA parse. Hints WIN where present: they are structured
 * and unfrozen, whereas the UA string lies about Windows and macOS versions by design.
 * Everything stays best-effort — the low-entropy hints only ship over HTTPS/localhost
 * on Chromium, and the high-entropy ones need an `Accept-CH` opt-in.
 */
export function applyClientHints(parsed: ParsedUserAgent, hints: ClientHints | null | undefined): ParsedUserAgent {
  if (!hints) return parsed;
  const next = { ...parsed };

  const brand = brandFromHint(hints.fullVersionList) ?? brandFromHint(hints.ua);
  if (brand) {
    next.browser_name = brand.name;
    next.browser_version = trimVersion(brand.version, 1) ?? next.browser_version;
    next.engine_name = next.engine_name ?? 'Blink';
  }

  const platform = unquote(hints.platform);
  if (platform && platform !== 'Unknown') {
    next.os_name = platform === 'Mac OS X' ? 'macOS' : platform;
  }
  const platformVersion = unquote(hints.platformVersion);
  if (platformVersion && platformVersion !== '0.0.0') {
    // Windows client hints encode 13+ as "Windows 11"; below that the mapping is muddy,
    // so only that one unambiguous case is translated.
    if (next.os_name === 'Windows') {
      const major = Number.parseInt(platformVersion.split('.')[0] ?? '', 10);
      next.os_version = Number.isFinite(major) && major >= 13 ? '11' : (next.os_version ?? '10');
    } else {
      next.os_version = trimVersion(platformVersion, 3);
    }
  }

  const model = unquote(hints.model);
  if (model) next.device_model = model;

  if (hints.mobile === '?1' && next.device_type === 'desktop') next.device_type = 'mobile';
  if (hints.mobile === '?0' && next.device_type === 'mobile' && !model) next.device_type = 'desktop';

  return next;
}

/**
 * The one-line label shown in the session list: "Chrome 141 on macOS 15" — the same
 * shape a person would use out loud. Falls back progressively so there is always
 * SOMETHING to render, ending at "Unknown device".
 */
export function deviceLabel(p: ParsedUserAgent): string {
  const browser = [p.browser_name, p.browser_version].filter(Boolean).join(' ');
  const os = [p.os_name, p.os_version].filter(Boolean).join(' ');
  // A named phone/tablet beats the OS: "Chrome on Pixel 8" is more recognizable.
  const platform = p.device_model && p.device_model !== os ? p.device_model : os;
  if (browser && platform) return `${browser} on ${platform}`;
  return browser || platform || 'Unknown device';
}
