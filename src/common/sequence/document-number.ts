import type { Prisma } from '@/generated/prisma/client';

/**
 * Human document numbers (PRJ-0001, OB-2611-0001, CT-2026-0001 …) backed by `DocumentSequence`.
 *
 * Call INSIDE the transaction that creates the document, so a rolled-back create does not burn
 * a number. The upsert compiles to `INSERT … ON CONFLICT DO UPDATE SET last_no = last_no + 1`,
 * which takes a row lock — two concurrent creates get different numbers.
 */
export async function nextDocumentNo(
  tx: Prisma.TransactionClient,
  organizationId: bigint,
  docType: string,
  periodKey = '',
): Promise<number> {
  const row = await tx.documentSequence.upsert({
    where: { organization_id_doc_type_period_key: { organization_id: organizationId, doc_type: docType, period_key: periodKey } },
    create: { organization_id: organizationId, doc_type: docType, period_key: periodKey, last_no: 1 },
    update: { last_no: { increment: 1 } },
    select: { last_no: true },
  });
  return row.last_no;
}

/** `PRJ` + 1 → `PRJ-0001`; with a period: `OB` + `2611` + 1 → `OB-2611-0001`. */
export function formatDocumentNo(docType: string, no: number, periodKey = ''): string {
  const n = String(no).padStart(4, '0');
  return periodKey ? `${docType}-${periodKey}-${n}` : `${docType}-${n}`;
}

/** Reserve `count` numbers at once (one row lock); returns the first. For bulk creates. */
export async function nextDocumentRange(
  tx: Prisma.TransactionClient,
  organizationId: bigint,
  docType: string,
  periodKey: string,
  count: number,
): Promise<number> {
  const row = await tx.documentSequence.upsert({
    where: { organization_id_doc_type_period_key: { organization_id: organizationId, doc_type: docType, period_key: periodKey } },
    create: { organization_id: organizationId, doc_type: docType, period_key: periodKey, last_no: count },
    update: { last_no: { increment: count } },
    select: { last_no: true },
  });
  return row.last_no - count + 1;
}
