import { z } from 'zod';

/**
 * The username kernel — the ONE place that knows what a username is.
 *
 * A username is a sign-in ID for people who have no email (front-line staff). It is
 * GLOBALLY unique on `User`, not per shop, so every app keeps a single "username or email" box
 * with no shop-code field. Canonical form: lowercase, 3–32 chars of `a-z 0-9 . _ -`, starting
 * and ending with a letter or digit.
 *
 * It never contains "@". That is load-bearing: {@link parseSignInId} classifies whatever was
 * typed into the sign-in box as an email when it contains "@" and as a username otherwise, so
 * the two namespaces can never collide or be confused.
 *
 * The same pattern is enforced by the `user_username_format` CHECK (migration
 * 20260923215837_username_optional_email) as a backstop for any write path that skips this file.
 */

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;

/** Canonical username shape. Mirrors the `user_username_format` CHECK exactly. */
export const USERNAME_RE = /^[a-z0-9][a-z0-9._-]{1,30}[a-z0-9]$/;

/**
 * Names nobody may hold. Two groups:
 *  - words that would read as the platform itself (`admin`, `support`, `nafri`, `hankha`…), where a
 *    tenant holding one could impersonate staff to another tenant's employees;
 *  - generic role words (`owner`, `manager`, `staff`…). Usernames are global, so the first
 *    organization to type "manager" would take it from every other one forever; reserving
 *    them steers everyone to `manager.dokchampa`-style names from the start.
 */
export const RESERVED_USERNAMES: ReadonlySet<string> = new Set([
  'admin',
  'administrator',
  'root',
  'system',
  'support',
  'help',
  'nafri',
  'hankha',
  'owner',
  'manager',
  'staff',
  'user',
  'guest',
  'api',
  'me',
  'null',
  'undefined',
]);

/** NFKC folds full-width input from CJK/Thai keyboards (`ｎｏｙ１` → `noy1`) before lowercasing. */
export function normalizeUsername(raw: string): string {
  return raw.normalize('NFKC').trim().toLowerCase();
}

export type UsernameProblem = 'invalid' | 'reserved';

/** Why an already-normalized username can't be used, or null when it can. */
export function usernameProblem(normalized: string): UsernameProblem | null {
  if (!USERNAME_RE.test(normalized)) return 'invalid';
  if (RESERVED_USERNAMES.has(normalized)) return 'reserved';
  return null;
}

const INVALID_MESSAGE =
  'Username must be 3–32 characters: a–z, 0–9, dot, underscore or hyphen, starting and ending with a letter or digit';

/** A username field: normalizes, then validates. Output is always the canonical form. */
export function zUsername() {
  return z
    .string()
    .max(64)
    .transform(normalizeUsername)
    .pipe(
      z
        .string()
        .regex(USERNAME_RE, INVALID_MESSAGE)
        .refine((v) => !RESERVED_USERNAMES.has(v), 'That username is reserved'),
    );
}

export type SignInId = { kind: 'email'; value: string } | { kind: 'username'; value: string };

/**
 * Classify what someone typed into the sign-in box. Contains "@" → email, otherwise a
 * username; both lowercased. Returns null for blank input. Deliberately does NOT validate the
 * username shape: a malformed one simply matches no account, and the caller must answer that
 * exactly like a wrong password anyway.
 */
export function parseSignInId(raw: string): SignInId | null {
  const value = raw.normalize('NFKC').trim().toLowerCase();
  if (!value) return null;
  return value.includes('@') ? { kind: 'email', value } : { kind: 'username', value };
}

/**
 * Turn free text (a requested username that was taken, or a person's name) into a valid
 * username base: diacritics stripped, spaces → dots, everything outside the alphabet dropped.
 * Null when fewer than 3 usable characters survive — e.g. a name typed in Lao script, which
 * has no ASCII form to suggest.
 */
export function usernameBase(raw: string): string | null {
  const base = raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, '.')
    .replace(/[^a-z0-9._-]/g, '')
    .replace(/[._-]{2,}/g, '.')
    .replace(/^[._-]+/, '')
    .slice(0, USERNAME_MAX)
    .replace(/[._-]+$/, '');
  return base.length >= USERNAME_MIN ? base : null;
}

/**
 * Ordered alternatives to offer when `base` is taken: `base.orgslug`, then `base2`…`base9`.
 * Each is trimmed to fit and must itself be a valid, unreserved username. The caller picks the
 * first one no account holds.
 */
export function usernameCandidates(base: string, orgSlug?: string | null): string[] {
  const slug = orgSlug ? usernameBase(orgSlug) : null;
  const fit = (stem: string, suffix: string) =>
    `${stem.slice(0, USERNAME_MAX - suffix.length).replace(/[._-]+$/, '')}${suffix}`;
  const raw = [
    ...(slug ? [fit(base, `.${slug.slice(0, 16)}`)] : []),
    ...Array.from({ length: 8 }, (_, i) => fit(base, String(i + 2))),
  ];
  return [...new Set(raw)].filter((c) => c !== base && usernameProblem(c) === null);
}
