import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * RFC 6238 TOTP (and its RFC 4226 HOTP core) implemented on `node:crypto` — no
 * third-party dependency. Authenticator apps (Google Authenticator, 1Password,
 * Authy, …) all speak the SHA1 / 6-digit / 30-second default, so that is what we
 * emit and verify. Kept deliberately small and pure so it is trivially unit-testable
 * (see totp.test.ts, which checks it against the RFC 6238 reference vectors).
 */

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const DEFAULT_DIGITS = 6;
const DEFAULT_PERIOD = 30;

/** RFC 4648 base32 encode, no padding — the encoding TOTP secrets are shared in. */
export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

/** RFC 4648 base32 decode — tolerant of lowercase, whitespace and '=' padding. */
export function base32Decode(input: string): Buffer {
  const cleaned = input
    .toUpperCase()
    .replace(/=+$/, '')
    .replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(char);
    if (idx === -1) throw new Error('Invalid base32 character');
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

/** A fresh random base32 secret. 20 bytes / 160 bits is the RFC 4226 recommendation. */
export function generateTotpSecret(bytes = 20): string {
  return base32Encode(randomBytes(bytes));
}

/** RFC 4226 HOTP for one counter value. */
function hotp(secret: Buffer, counter: number, digits: number): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac('sha1', secret).update(buf).digest();
  // RFC 4226 dynamic truncation: 4 bytes at the low-nibble offset, high bit masked off.
  const offset = hmac.readUInt8(hmac.length - 1) & 0x0f;
  const binary = hmac.readUInt32BE(offset) & 0x7fffffff;
  return (binary % 10 ** digits).toString().padStart(digits, '0');
}

interface TotpOptions {
  timestamp?: number;
  period?: number;
  digits?: number;
}

/** The TOTP code for a moment in time (defaults to now). */
export function generateTotp(secretBase32: string, options: TotpOptions = {}): string {
  const { timestamp = Date.now(), period = DEFAULT_PERIOD, digits = DEFAULT_DIGITS } = options;
  const counter = Math.floor(timestamp / 1000 / period);
  return hotp(base32Decode(secretBase32), counter, digits);
}

/**
 * Verify a submitted code within ± `window` periods (default 1 → tolerates roughly
 * 30s of clock skew each way). Compares in constant time and rejects anything that
 * isn't exactly `digits` digits before doing any crypto.
 */
export function verifyTotp(
  secretBase32: string,
  token: string,
  options: TotpOptions & { window?: number } = {},
): boolean {
  const { timestamp = Date.now(), period = DEFAULT_PERIOD, digits = DEFAULT_DIGITS, window = 1 } = options;
  const normalized = token.replace(/\s+/g, '');
  if (normalized.length !== digits || !/^\d+$/.test(normalized)) return false;

  const secret = base32Decode(secretBase32);
  const counter = Math.floor(timestamp / 1000 / period);
  const submitted = Buffer.from(normalized);
  for (let error = -window; error <= window; error++) {
    const candidate = Buffer.from(hotp(secret, counter + error, digits));
    if (candidate.length === submitted.length && timingSafeEqual(candidate, submitted)) return true;
  }
  return false;
}

/**
 * The `otpauth://` URI an authenticator app consumes (usually via a QR code). The
 * label is `issuer:account`, and `issuer` is repeated as a query param so apps that
 * ignore the label prefix still group the entry correctly.
 */
export function buildOtpauthUri(params: {
  secret: string;
  accountName: string;
  issuer: string;
  digits?: number;
  period?: number;
}): string {
  const { secret, accountName, issuer, digits = DEFAULT_DIGITS, period = DEFAULT_PERIOD } = params;
  const label = encodeURIComponent(`${issuer}:${accountName}`);
  const query = new URLSearchParams({
    secret,
    issuer,
    algorithm: 'SHA1',
    digits: String(digits),
    period: String(period),
  });
  return `otpauth://totp/${label}?${query.toString()}`;
}
