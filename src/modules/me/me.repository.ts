import type { ApiKey, Prisma, User } from '@/generated/prisma/client';
import { BaseRepository } from '@/infra/prisma';
import type { MePreferences } from '@/modules/me/me.types';


export interface CreateApiKeyRow {
  organizationId: bigint;
  userId: bigint;
  name: string;
  keyPrefix: string;
  keyHash: string;
  scopes: string[];
  expiresAt: Date | null;
}

/**
 * Data access for the self-service /me surface: API keys and per-user
 * preferences. Auth Sessions are read via the auth repository (reused), so they
 * are intentionally absent here.
 */
export class MeRepository extends BaseRepository {
  // ── User (self) ─────────────────────────────────────────────────────────────

  findUserById(id: bigint): Promise<User | null> {
    return this.db.user.findUnique({ where: { id } });
  }

  /** Case-insensitive collision check for a staged email change (emails are lowercased). */
  findUserByEmail(email: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { email } });
  }

  findUserByUsername(username: string): Promise<User | null> {
    return this.db.user.findUnique({ where: { username } });
  }

  /** Which of these usernames some account already holds — feeds the 409's `suggestion`. */
  async findTakenUsernames(usernames: string[]): Promise<Set<string>> {
    if (!usernames.length) return new Set();
    const rows = await this.db.user.findMany({
      where: { username: { in: usernames } },
      select: { username: true },
    });
    return new Set(rows.map((r) => r.username).filter((u): u is string => u !== null));
  }

  /** Resolve a staged email change by its opaque token hash (verify step). */
  findByPendingEmailTokenHash(tokenHash: string): Promise<User | null> {
    return this.db.user.findFirst({ where: { pending_email_token_hash: tokenHash } });
  }

  /**
   * The org a person lands in at sign-in: their first accepted, live membership, the rule
   * `AuthService.activeOrgId` applies. For an audit row with no session to name the org — the
   * public email-change verify link. Ordered, so a multi-shop account gets one answer every time.
   */
  async findSignInOrgId(userId: bigint): Promise<bigint | null> {
    const member = await this.db.organizationMember.findFirst({
      where: { user_id: userId, deleted_at: null, accepted_at: { not: null } },
      orderBy: { id: 'asc' },
      select: { organization_id: true },
    });
    return member?.organization_id ?? null;
  }

  /** Self-service profile / email-change writes (name / bio / phone / avatar_url / pending_email_*). */
  updateUser(id: bigint, data: Prisma.UserUncheckedUpdateInput): Promise<User> {
    return this.db.user.update({ where: { id }, data });
  }

  // ── API keys ──────────────────────────────────────────────────────────────

  /** The user's keys in the current org (org filter applied only when in an org). */
  listApiKeys(userId: bigint, organizationId: bigint | null): Promise<ApiKey[]> {
    return this.db.apiKey.findMany({
      where: {
        user_id: userId,
        ...(organizationId ? { organization_id: organizationId } : {}),
        ...this.notDeleted,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  findApiKeyById(id: bigint): Promise<ApiKey | null> {
    return this.db.apiKey.findUnique({ where: { id } });
  }

  createApiKey(input: CreateApiKeyRow): Promise<ApiKey> {
    return this.db.apiKey.create({
      data: {
        organization_id: input.organizationId,
        user_id: input.userId,
        name: input.name,
        key_prefix: input.keyPrefix,
        key_hash: input.keyHash,
        scopes: input.scopes as Prisma.InputJsonValue,
        expires_at: input.expiresAt,
      },
    });
  }

  /** Revoke + soft-delete (matches the reference: a revoked key leaves the list). */
  revokeApiKey(id: bigint): Promise<ApiKey> {
    const now = new Date();
    return this.db.apiKey.update({ where: { id }, data: { revoked_at: now, deleted_at: now } });
  }

  // ── Preferences (the user's own `preferences` JSON column) ─────────────────────

  async findPreferences(userId: bigint): Promise<{ value: Prisma.JsonValue } | null> {
    const row = await this.db.user.findUnique({ where: { id: userId }, select: { preferences: true } });
    return row?.preferences == null ? null : { value: row.preferences };
  }

  async upsertPreferences(userId: bigint, value: MePreferences): Promise<{ value: Prisma.JsonValue }> {
    const row = await this.db.user.update({
      where: { id: userId },
      data: { preferences: value as unknown as Prisma.InputJsonValue },
      select: { preferences: true },
    });
    return { value: row.preferences ?? {} };
  }

  // ── MFA recovery codes (one-time, hashed) ───────────────────────────────────

  /** Unused codes left for the user — surfaced by GET /me/security/mfa/status. */
  countUnusedRecoveryCodes(userId: bigint): Promise<number> {
    return this.db.mfaRecoveryCode.count({ where: { user_id: userId, used_at: null } });
  }

  /** Swap the whole batch (enrollment / regenerate). Codes are hard rows, not soft-deleted. */
  async replaceRecoveryCodes(userId: bigint, codeHashes: string[]): Promise<void> {
    await this.db.mfaRecoveryCode.deleteMany({ where: { user_id: userId } });
    await this.db.mfaRecoveryCode.createMany({
      data: codeHashes.map((code_hash) => ({ user_id: userId, code_hash })),
    });
  }

  async deleteRecoveryCodes(userId: bigint): Promise<void> {
    await this.db.mfaRecoveryCode.deleteMany({ where: { user_id: userId } });
  }

  /**
   * Atomically consume one unused code by hash. `updateMany` with `used_at: null` in the
   * filter makes the mark-used a single guarded write, so a replayed code (already used)
   * or a concurrent second use affects zero rows. Returns whether a code was consumed.
   */
  async consumeRecoveryCode(userId: bigint, codeHash: string): Promise<boolean> {
    const { count } = await this.db.mfaRecoveryCode.updateMany({
      where: { user_id: userId, code_hash: codeHash, used_at: null },
      data: { used_at: new Date() },
    });
    return count > 0;
  }
}

export const meRepository = new MeRepository();
