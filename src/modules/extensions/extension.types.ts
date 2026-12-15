import type { ObjectionType, RequestStatus } from '@/generated/prisma/client';
import type { Paginated } from '@/common/utils/pagination';
import type { ApprovalRequestView } from '@/modules/approvals/approval.types';
import type { ObligationDocumentView } from '@/modules/obligations/obligation.types';
import type { ExtensionTab } from '@/modules/extensions/extension.rules';

/** One row of "ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ". */
export interface ExtensionListItem {
  id: bigint;
  code: string | null;
  type: ObjectionType;
  status: RequestStatus;
  tab: ExtensionTab;
  company: string;
  project_id: bigint;
  obligation: { id: bigint; code: string; type: string; status: string };
  /** What the obligation still owes. */
  amount: bigint;
  /** "ກຳນົດເດີມ" / "ກຳນົດທີ່ຂໍ" and the days between them. */
  from_due_date: string | null;
  new_due_date: string | null;
  extra_days: number | null;
  installments: number | null;
  submitted_at: string | null;
  created_at: string;
}

export type ExtensionList = Paginated<ExtensionListItem> & { counts: Record<'all' | ExtensionTab, number> };

export interface ExtensionDetail extends ExtensionListItem {
  reason: string;
  decision_note: string | null;
  decided_at: string | null;
  decided_by: { id: bigint; name: string } | null;
  created_by: { id: bigint; name: string } | null;
  /** The OBJECTION approval it was sent with (steps for the chain card and the decide buttons). */
  approval: ApprovalRequestView | null;
  documents: ObligationDocumentView[];
}

/** "ເລືອກພັນທະ" in the create form. */
export interface ExtensionOption {
  id: bigint;
  code: string;
  company: string;
  balance: bigint;
  due_date: string;
}
