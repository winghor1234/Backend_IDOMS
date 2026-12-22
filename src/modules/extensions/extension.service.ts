import { NotFoundError } from '@/common/errors';
import type { DataScope } from '@/common/access/data-scope';
import { fileRefs } from '@/common/files/file-ref.repository';
import { actorNames } from '@/common/people/actor-name.repository';
import { isoDate } from '@/common/utils/date-only';
import { paginate } from '@/common/utils/pagination';
import type { XlsxExport } from '@/common/utils/xlsx';
import { type ApprovalService, approvalService } from '@/modules/approvals/approval.service';
import { type ObligationService, obligationService } from '@/modules/obligations/obligation.service';
import type { ExtensionInput } from '@/modules/obligations/obligation.schema';
import {
  type ExtensionDetailRow,
  type ExtensionRepository,
  type ExtensionRow,
  extensionRepository,
} from '@/modules/extensions/extension.repository';
import {
  EXTENSION_STATUS_LO,
  EXTENSION_TABS,
  EXTENSION_TYPE_LO,
  extraDays,
  tabOf,
} from '@/modules/extensions/extension.rules';
import type { ExtensionFilters, ListExtensionsQuery } from '@/modules/extensions/extension.schema';
import type { ExtensionDetail, ExtensionList, ExtensionListItem, ExtensionOption } from '@/modules/extensions/extension.types';

const EXPORT_LIMIT = 5000;
const day = (d: Date | null) => (d ? isoDate(d) : null);

function toItem(x: ExtensionRow): ExtensionListItem {
  const o = x.obligation;
  return {
    id: x.id,
    code: x.code,
    type: x.type,
    status: x.status,
    tab: tabOf(x.status),
    company: o.project.company.name,
    project_id: o.project.id,
    obligation: { id: o.id, code: o.code, type: o.obligation_type.name, status: o.status },
    amount: o.balance,
    from_due_date: day(x.from_due_date),
    new_due_date: day(x.new_due_date),
    extra_days: extraDays(x.from_due_date, x.new_due_date),
    installments: x.installments,
    submitted_at: x.submitted_at?.toISOString() ?? null,
    created_at: x.created_at.toISOString(),
  };
}

/**
 * ຄຳຮ້ອງເລື່ອນ / ຜ່ອນຜັນ (design `Per` extensions): the list, detail and export of extension-type
 * requests. Filing and sending belong to the obligations module (it owns the objection and moves
 * the obligation); the decisions go through the obligation's approval like any other request.
 */
export class ExtensionService {
  constructor(
    private readonly repo: ExtensionRepository = extensionRepository,
    private readonly obligations: Pick<ObligationService, 'createExtension' | 'submitExtension'> = obligationService,
    private readonly approvals: Pick<ApprovalService, 'get'> = approvalService,
  ) {}

  async list(organizationId: bigint, scope: DataScope, q: ListExtensionsQuery): Promise<ExtensionList> {
    const [[rows, total], counts] = await Promise.all([
      this.repo.list(organizationId, scope, q, q),
      this.repo.countByStatus(organizationId, scope, q),
    ]);
    const byTab = Object.fromEntries(EXTENSION_TABS.map((t) => [t, 0])) as Record<(typeof EXTENSION_TABS)[number], number>;
    for (const c of counts) byTab[tabOf(c.status)] += c._count._all;
    const all = Object.values(byTab).reduce((a, b) => a + b, 0);
    return { ...paginate(rows.map(toItem), total, q), counts: { all, ...byTab } };
  }

  async get(organizationId: bigint, id: bigint): Promise<ExtensionDetail> {
    const x = await this.load(organizationId, id);
    const [who, files, approval] = await Promise.all([
      actorNames.lookup([x.created_by, x.decided_by]),
      fileRefs.metaOf(organizationId, x.documents.map((d) => d.file_id)),
      x.approval_id ? this.approvals.get(organizationId, x.approval_id) : null,
    ]);
    return {
      ...toItem(x),
      reason: x.reason,
      decision_note: x.decision_note,
      decided_at: x.decided_at?.toISOString() ?? null,
      decided_by: who(x.decided_by),
      created_by: who(x.created_by),
      approval,
      documents: x.documents.map((d) => ({
        id: d.id,
        kind: d.kind,
        title: d.title,
        file_id: d.file_id,
        ...files(d.file_id),
        created_at: d.created_at.toISOString(),
      })),
    };
  }

  async options(organizationId: bigint, scope: DataScope, q?: string): Promise<{ items: ExtensionOption[] }> {
    const rows = await this.repo.options(organizationId, scope, q);
    return {
      items: rows.map((o) => ({
        id: o.id,
        code: o.code,
        company: o.project.company.name,
        balance: o.balance,
        due_date: isoDate(o.due_date),
      })),
    };
  }

  /** "ສ້າງຄຳຮ້ອງ" — a draft, or sent at once. */
  async create(organizationId: bigint, userId: bigint, input: ExtensionInput): Promise<ExtensionDetail> {
    return this.get(organizationId, await this.obligations.createExtension(organizationId, userId, input));
  }

  /** "ສົ່ງຄຳຮ້ອງ" of a draft. */
  async submit(organizationId: bigint, userId: bigint, id: bigint): Promise<ExtensionDetail> {
    await this.load(organizationId, id);
    await this.obligations.submitExtension(organizationId, userId, id);
    return this.get(organizationId, id);
  }

  async exportXlsx(organizationId: bigint, scope: DataScope, f: ExtensionFilters): Promise<XlsxExport> {
    const [rows] = await this.repo.list(organizationId, scope, f, { limit: EXPORT_LIMIT, offset: 0 });
    return {
      filename: `extension-requests-${isoDate(new Date())}.xlsx`,
      sheets: [
        {
          name: 'ຄຳຮ້ອງເລື່ອນ',
          headers: ['ເລກຄຳຮ້ອງ', 'ໜ່ວຍທຸລະກິດ', 'ພັນທະ', 'ປະເພດ', 'ຍອດ (₭)', 'ກຳນົດເດີມ', 'ກຳນົດທີ່ຂໍ', 'ເພີ່ມ (ມື້)', 'ສະຖານະ'],
          rows: rows.map(toItem).map((x) => [
            x.code,
            x.company,
            x.obligation.code,
            EXTENSION_TYPE_LO[x.type] ?? x.type,
            x.amount,
            x.from_due_date,
            x.new_due_date,
            x.extra_days,
            EXTENSION_STATUS_LO[x.tab],
          ]),
          numFmts: { 4: '#,##0' },
        },
      ],
    };
  }

  private async load(organizationId: bigint, id: bigint): Promise<ExtensionDetailRow> {
    const x = await this.repo.find(organizationId, id);
    if (!x) throw new NotFoundError('Request not found');
    return x;
  }
}

export const extensionService = new ExtensionService();
