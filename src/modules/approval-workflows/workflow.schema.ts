import { z } from 'zod';
import { zId, zIdNullable } from '@/common/validation/id-schema';
import { MAX_SLA_DAYS, MAX_STAGES, STAGE_KINDS, WORKFLOW_TYPES } from '@/modules/approval-workflows/workflow.rules';

export const workflowTypeParam = z.object({ type: z.enum(WORKFLOW_TYPES) });

/** One stage of a draft. A draft may be incomplete (no people yet); publishing checks it. */
const stageSchema = z.object({
  name: z.string().trim().max(120),
  kind: z.enum(STAGE_KINDS),
  role_id: zIdNullable(),
  sla_days: z.number().int().min(1).max(MAX_SLA_DAYS),
  allow_return: z.boolean(),
  require_comment: z.boolean(),
  assignee_ids: z
    .array(zId())
    .max(20)
    .refine((ids) => new Set(ids.map(String)).size === ids.length, 'A person is listed twice'),
});

/** PUT /approval-workflows/:type/draft — the whole stage list, in order. */
export const saveDraftSchema = z.object({
  stages: z.array(stageSchema).min(1, 'A workflow needs at least one stage').max(MAX_STAGES),
});

export type SaveDraftInput = z.infer<typeof saveDraftSchema>;
