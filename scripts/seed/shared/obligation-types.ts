import type { PrismaClient } from '@/generated/prisma/client';

/** The obligation types every organization needs (section 5 cycles map onto them by frequency). */
export const OBLIGATION_TYPES = [
  { code: 'MONTHLY', name: 'ພັນທະປະຈຳເດືອນ', frequency: 'MONTHLY', sort_order: 1 },
  { code: 'QUARTERLY', name: 'ພັນທະປະຈຳງວດ', frequency: 'QUARTERLY', sort_order: 2 },
  { code: 'YEARLY', name: 'ພັນທະປະຈຳປີ', frequency: 'YEARLY', sort_order: 3 },
] as const;

export type ObligationTypeCode = (typeof OBLIGATION_TYPES)[number]['code'];

/** Upserts the types on (org, code); returns their ids by code. Idempotent. */
export async function seedObligationTypes(
  prisma: PrismaClient,
  orgId: bigint,
): Promise<Map<ObligationTypeCode, bigint>> {
  const ids = new Map<ObligationTypeCode, bigint>();
  for (const t of OBLIGATION_TYPES) {
    const row = await prisma.obligationType.upsert({
      where: { organization_id_code: { organization_id: orgId, code: t.code } },
      update: { name: t.name, frequency: t.frequency, sort_order: t.sort_order, is_active: true },
      create: { organization_id: orgId, code: t.code, name: t.name, frequency: t.frequency, sort_order: t.sort_order },
    });
    ids.set(t.code, row.id);
  }
  return ids;
}
