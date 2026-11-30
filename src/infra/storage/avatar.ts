import { env } from '@/config/env';
import { getStorage } from '@/infra/storage';

/**
 * A stored avatar pointer is an INTERNAL storage key (ours to re-sign) unless it is an
 * absolute URL (SSO / legacy value) or a local `/uploads` path, which pass through as-is.
 * This is the rule `/me` has always used; it lives here so every serializer that returns a
 * user avatar (members, users, orders, /me) — and, since the org-logo upload, every
 * serializer that returns `Organization.logo_url` — resolves it the same way instead of
 * rendering a raw value, which on a private bucket is a presigned URL that expires within
 * the hour.
 */
export function isInternalAvatarKey(value: string | null | undefined): value is string {
  return !!value && !value.startsWith('http') && !value.startsWith('/');
}

/**
 * Recover the storage key from a presigned URL WE minted for our own bucket, e.g.
 * `https://<acct>.r2.cloudflarestorage.com/<bucket>/<key>?X-Amz-Signature=…`.
 *
 * Rows written before a column had a re-sign path (`Organization.logo_url`, and anything
 * the dev seed pointed at a `.url` rather than a `.key`) hold one of these frozen in the
 * database, where it dies at the signature's expiry — a permanently broken image with no
 * way back short of a re-upload. Recovering the key lets {@link resolveAvatarUrl} sign a
 * fresh one per request, so those rows heal themselves instead of needing a data migration.
 *
 * Deliberately narrow: only OUR endpoint host, only path-style (`forcePathStyle: true` in
 * the S3 adapter), and only when a signature is actually present — a public/CDN URL a
 * customer pasted in is left exactly as it is.
 */
export function storageKeyFromPresignedUrl(
  raw: string,
  endpoint: string | undefined = env.S3_ENDPOINT_URL,
  bucket: string | undefined = env.S3_BUCKET,
): string | null {
  if (!endpoint || !bucket) return null;
  let url: URL;
  let base: URL;
  try {
    url = new URL(raw);
    base = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.host !== base.host) return null;
  if (!url.searchParams.has('X-Amz-Signature')) return null;
  const prefix = `/${bucket}/`;
  if (!url.pathname.startsWith(prefix)) return null;
  return decodeURIComponent(url.pathname.slice(prefix.length)) || null;
}

/**
 * Turn a stored avatar pointer into a URL the client can load: internal keys are
 * (re-)signed per request so presigned S3/R2 links stay fresh; a stale presigned URL for
 * our own bucket is re-signed from its recovered key; external URLs and local paths are
 * returned untouched. Cheap enough to call per row — S3 presigning is local SigV4 signing
 * with no network round-trip.
 *
 * `cache` is an optional page-level `Map<key, url>` a list endpoint can pass so the same key
 * (e.g. the same avatar reused across rows) is signed once per page instead of once per row.
 * Omitted by default, matching every existing caller's behavior exactly.
 */
export async function resolveAvatarUrl(
  raw: string | null | undefined,
  cache?: Map<string, string>,
): Promise<string | null> {
  if (isInternalAvatarKey(raw)) return signedUrl(raw, cache);
  if (!raw) return null;
  const legacyKey = storageKeyFromPresignedUrl(raw);
  return legacyKey ? signedUrl(legacyKey, cache) : raw;
}

async function signedUrl(key: string, cache?: Map<string, string>): Promise<string> {
  if (!cache) return getStorage().getUrl(key);
  if (!cache.has(key)) cache.set(key, await getStorage().getUrl(key));
  return cache.get(key)!;
}
