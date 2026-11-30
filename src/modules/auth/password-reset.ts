import { generateOpaqueToken } from '@/access';
import { env } from '@/config/env';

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
export function issueResetGrant(): ResetGrant {
  const { token, hash } = generateOpaqueToken();
  return { token, hash, expiresAt: new Date(Date.now() + env.resetTtlSec * 1000) };
}
