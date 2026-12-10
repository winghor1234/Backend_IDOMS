import type { Request, Response } from 'express';
import { orgOf, userOf } from '@/common/http/auth-context';
import type { WorkflowType } from '@/modules/approval-workflows/workflow.rules';
import { workflowService } from '@/modules/approval-workflows/workflow.service';

const typeOf = (req: Request) => req.params.type as WorkflowType;

export const workflowController = {
  /** GET /approval-workflows/options — roles and active people for the stage editor. */
  async options(req: Request, res: Response): Promise<void> {
    res.json(await workflowService.options(orgOf(req)));
  },

  /** GET /approval-workflows/:type — published version, draft, built-in chain. */
  async overview(req: Request, res: Response): Promise<void> {
    res.json(await workflowService.overview(orgOf(req), typeOf(req)));
  },

  /** PUT /approval-workflows/:type/draft — save the whole stage list as the draft. */
  async saveDraft(req: Request, res: Response): Promise<void> {
    res.json(await workflowService.saveDraft(orgOf(req), userOf(req), typeOf(req), req.body));
  },

  /** DELETE /approval-workflows/:type/draft */
  async discardDraft(req: Request, res: Response): Promise<void> {
    res.json(await workflowService.discardDraft(orgOf(req), typeOf(req)));
  },

  /** POST /approval-workflows/:type/publish */
  async publish(req: Request, res: Response): Promise<void> {
    res.json(await workflowService.publish(orgOf(req), userOf(req), typeOf(req)));
  },
};
