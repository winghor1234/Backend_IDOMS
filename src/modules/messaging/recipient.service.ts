import { isoDate, todayUtc } from '@/common/utils/date-only';
import type { DataScope } from '@/common/access/data-scope';
import type { AUDIENCES, RecipientsQuery } from '@/modules/messaging/messaging.schema';
import type { RecipientItem, RecipientPreview } from '@/modules/messaging/messaging.types';
import {
  type CompanyContactRow,
  type OpenObligationRow,
  type RecipientRepository,
  recipientRepository,
} from '@/modules/messaging/recipient.repository';
import { REMINDABLE } from '@/modules/messaging/reminder.rules';

type Audience = (typeof AUDIENCES)[number];

/** "ໃກ້ຄົບກຳນົດ 30 ມື້" */
const DUE_SOON_DAYS = 30;
const DAY_MS = 86_400_000;
const PREVIEW_LIMIT = 100;
const PICKER_LIMIT = 50;

export interface Target {
  company: CompanyContactRow;
  obligation: Pick<OpenObligationRow, 'id' | 'code' | 'balance' | 'due_date'> | null;
}

const fromObligation = (o: OpenObligationRow): Target => ({ company: o.project.company, obligation: o });

function toItem(t: Target): RecipientItem {
  const c = t.company.contacts[0];
  return {
    company_id: t.company.id,
    name: t.company.name,
    contact_name: c?.full_name ?? null,
    phone: c?.phone || t.company.phone,
    email: c?.email || t.company.email,
    obligation: t.obligation
      ? { id: t.obligation.id, code: t.obligation.code, due_date: isoDate(t.obligation.due_date), balance: t.obligation.balance }
      : null,
  };
}

/** "ຜູ້ຮັບ": who an audience means — one target per obligation (near due / overdue) or per business. */
export class RecipientService {
  constructor(private readonly repo: RecipientRepository = recipientRepository) {}

  /** `scope` = the sender's branch data scope: no audience reaches another branch's businesses. */
  async resolve(organizationId: bigint, scope: DataScope, audience: Audience, companyIds: bigint[] = [], now: Date = new Date()): Promise<Target[]> {
    const today = todayUtc(now);
    if (audience === 'DUE_SOON') {
      const to = new Date(today.getTime() + (DUE_SOON_DAYS + 1) * DAY_MS);
      return (await this.repo.openObligations(organizationId, scope, REMINDABLE, { from: today, to })).map(fromObligation);
    }
    if (audience === 'OVERDUE') {
      return (await this.repo.openObligations(organizationId, scope, REMINDABLE, { to: today })).map(fromObligation);
    }
    const companies = await this.repo.companies(organizationId, scope, audience === 'PICK' ? { ids: companyIds } : {});
    return this.withNearestObligation(organizationId, scope, companies);
  }

  /** The count + list the form shows; PICK without ids is the picker's search ("ເລືອກເອງ", by `q`). */
  async preview(organizationId: bigint, scope: DataScope, query: RecipientsQuery): Promise<RecipientPreview> {
    if (query.audience === 'PICK' && !query.company_ids?.length) {
      const companies = await this.repo.companies(organizationId, scope, { q: query.q || undefined, take: PICKER_LIMIT });
      return { total: companies.length, items: companies.map((company) => toItem({ company, obligation: null })) };
    }
    const targets = await this.resolve(organizationId, scope, query.audience, query.company_ids ?? []);
    return { total: targets.length, items: targets.slice(0, PREVIEW_LIMIT).map(toItem) };
  }

  /** A business-wide message still fills {ເລກພັນທະ} / {ຍອດເງິນ} from its nearest open obligation. */
  private async withNearestObligation(organizationId: bigint, scope: DataScope, companies: CompanyContactRow[]): Promise<Target[]> {
    if (!companies.length) return [];
    const open = await this.repo.openObligations(organizationId, scope, REMINDABLE, {}, companies.map((c) => c.id));
    const nearest = new Map<string, OpenObligationRow>();
    for (const o of open) {
      const key = o.project.company.id.toString();
      if (!nearest.has(key)) nearest.set(key, o);
    }
    return companies.map((company) => ({ company, obligation: nearest.get(company.id.toString()) ?? null }));
  }
}

export const recipientService = new RecipientService();
