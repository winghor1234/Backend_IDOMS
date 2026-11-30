import type { PrismaClient } from '@/generated/prisma/client';
import { range } from './generate';
import { resolveByNaturalKey } from './registry';

/**
 * Models the original seed never created (so they sat at 0 rows): MFA recovery codes. Reaches ≥20.
 *
 * Runs LATE — after the users have been seeded and their ids resolved.
 */
export async function seedExtras(prisma: PrismaClient, userIds: bigint[]): Promise<void> {
  const userAt = (i: number): bigint | null => userIds[i % Math.max(userIds.length, 1)] ?? null;

  // ── MFA recovery codes (≥20): 10 per user for the first 3 flagship users ───────
  let mfaCodes = 0;
  for (const ui of range(3)) {
    const userId = userAt(ui);
    if (userId === null) continue;
    for (const j of range(10)) {
      const codeHash = `seed-mfa-${userId}-${j}`;
      await resolveByNaturalKey(`mfa_${ui}_${j}`, {
        find: () => prisma.mfaRecoveryCode.findFirst({ where: { user_id: userId, code_hash: codeHash } }),
        update: (id) => prisma.mfaRecoveryCode.update({ where: { id }, data: { used_at: j < 2 ? new Date('2026-06-01T00:00:00Z') : null } }),
        create: () => prisma.mfaRecoveryCode.create({ data: { user_id: userId, code_hash: codeHash, used_at: j < 2 ? new Date('2026-06-01T00:00:00Z') : null } }),
      });
      mfaCodes += 1;
    }
  }

  console.log(`  ✓ extras: ${mfaCodes} MFA codes`);
}
