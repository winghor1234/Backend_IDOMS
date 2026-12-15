import { AuditAction, type ObligationStatus } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError, ConflictError } from '@/common/errors';
import { parseDate, todayUtc } from '@/common/utils/date-only';
import { type ObligationRepository, obligationRepository } from '@/modules/obligations/obligation.repository';
import { followUpBlock } from '@/modules/obligations/obligation.rules';
import type { FollowUpInput } from '@/modules/obligations/obligation.schema';
import { type ObligationService, obligationService } from '@/modules/obligations/obligation.service';
import type { ObligationDetailView } from '@/modules/obligations/obligation.types';

/**
 * "ບັນທຶກການຕິດຕາມ" (design `Obl` track page): tracking logs each contact with a company that still
 * owes — channel, what came of it, when to follow up next. It records work; it moves no status.
 */
export class ObligationFollowUpService {
  constructor(
    private readonly repo: ObligationRepository = obligationRepository,
    private readonly obligations: ObligationService = obligationService,
  ) {}

  async record(organizationId: bigint, userId: bigint, id: bigint, input: FollowUpInput): Promise<ObligationDetailView> {
    const o = await this.obligations.get(organizationId, id);
    const next = input.next_follow_up ? parseDate(input.next_follow_up) : undefined;
    const block = followUpBlock(o.status as ObligationStatus, next, todayUtc());
    if (block === 'status') throw new ConflictError(`A follow-up cannot be recorded in status ${o.status}`);
    if (block === 'past_date') throw new BadRequestError('The next follow-up cannot be in the past');

    await this.repo.addFollowUp({
      organization_id: organizationId,
      obligation_id: id,
      type: input.type,
      contacted_at: new Date(),
      contact_person: o.contact?.name ?? null,
      result: input.result,
      next_follow_up: next ?? null,
      created_by: userId,
    });
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.OBLIGATION,
      entityId: id,
      entityLabel: `${o.code} ${o.company.name}`,
      changes: [{ field: 'follow_up', from: null, to: `${input.type}: ${input.result}` }],
    });
    return this.obligations.get(organizationId, id);
  }
}

export const obligationFollowUpService = new ObligationFollowUpService();
