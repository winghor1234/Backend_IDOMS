import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from '@/config/env';

/**
 * AES-256-GCM seal/open for secrets that must be stored *reversibly* — the TOTP
 * secret is the motivating case: it has to be read back to verify codes, so unlike a
 * password it cannot be one-way hashed. Sealing keeps it ciphertext at rest, so a DB
 * dump alone never yields a working authenticator seed.
 *
 * The 256-bit key is derived from `JWT_SECRET`, so no extra env var is introduced.
 * Rotating `JWT_SECRET` makes previously-sealed values unreadable — acceptable, since
 * the same rotation already invalidates every issued token. GCM authenticates the
 * ciphertext, so tampering (or a wrong key) fails closed on `open`.
 *
 * Wire format: `v1.<iv>.<tag>.<ciphertext>`, each part base64url.
 */
const KEY = createHash('sha256').update(`mfa-secret-box:${env.JWT_SECRET}`).digest();
const VERSION = 'v1';

export function sealSecret(plaintext: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', KEY, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function openSecret(sealed: string): string {
  const [version, ivB64, tagB64, ctB64] = sealed.split('.');
  if (version !== VERSION || !ivB64 || !tagB64 || ctB64 === undefined) {
    throw new Error('Malformed sealed secret');
  }
  const decipher = createDecipheriv('aes-256-gcm', KEY, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(ctB64, 'base64url')), decipher.final()]).toString('utf8');
}
