import { generateOpaqueToken } from '@/access';
import { env } from '@/config/env';

/** Design `Auth`: a link someone asked for themselves works for 30 minutes (admin-issued setup links keep RESET_TOKEN_EXPIRE_HOURS). */
export const SELF_RESET_TTL_SEC = 30 * 60;

export interface ResetGrant {
  /** Handed to the recipient exactly once — it only ever exists inside the link. */
  token: string;
  /** The only half that is persisted (`user.password_reset_token_hash`). */
  hash: string;
  expiresAt: Date;
}

/**
 * Mint a fresh single-use password reset grant.
 *
 * Both issue sites (admin-issued and self-service forgot-password) go through here so
 * the TTL is computed in one place. Storing the returned `hash` overwrites whatever
 * grant the user had, which is the invalidation mechanism: at most one reset link is
 * live per account at any time.
 */
export function issueResetGrant(ttlSec = env.resetTtlSec): ResetGrant {
  const { token, hash } = generateOpaqueToken();
  return { token, hash, expiresAt: new Date(Date.now() + ttlSec * 1000) };
}
