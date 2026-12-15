import type { ObjectionType, RequestStatus } from '@/generated/prisma/client';

/* ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ — pure rules, unit-tested. The writes live in the obligations module. */

/** The list's tabs (design `Per` extensions): "all" plus these. */
export const EXTENSION_TABS = ['PENDING', 'APPROVED', 'REJECTED', 'DRAFT'] as const;
export type ExtensionTab = (typeof EXTENSION_TABS)[number];

/** A returned request is refused like a rejected one; a withdrawn one shows with them. */
export function statusesOf(tab: ExtensionTab): RequestStatus[] {
  return tab === 'REJECTED' ? ['REJECTED', 'RETURNED', 'CANCELLED'] : [tab];
}

export function tabOf(status: RequestStatus): ExtensionTab {
  return status === 'RETURNED' || status === 'CANCELLED' ? 'REJECTED' : status;
}

/** "+N ມື້" — whole days the new due date adds (both are UTC midnights). */
export const extraDays = (from: Date | null, to: Date | null): number | null =>
  from && to ? Math.round((to.getTime() - from.getTime()) / 86_400_000) : null;

export const EXTENSION_TYPE_LO: Record<string, string> = {
  EXTENSION: 'ຂໍຕໍ່ເວລາ',
  INSTALLMENT: 'ຂໍຜ່ອນຜັນ',
  DEFERRAL: 'ຂໍເລື່ອນຊຳລະ',
} satisfies Partial<Record<ObjectionType, string>>;

export const EXTENSION_STATUS_LO: Record<ExtensionTab, string> = {
  DRAFT: 'ຮ່າງ',
  PENDING: 'ລໍຖ້າອະນຸມັດ',
  APPROVED: 'ອະນຸມັດແລ້ວ',
  REJECTED: 'ປະຕິເສດ',
};
