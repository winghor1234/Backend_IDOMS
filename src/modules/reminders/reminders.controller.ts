import type { Request, Response } from 'express';
import { reminderService } from '@/modules/reminders/reminder.service';

const orgOf = (req: Request): bigint => req.authContext!.organization.id;

export const remindersController = {
  /** GET /reminders?obligation_id= — what was sent (or skipped) for one obligation. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await reminderService.listFor(orgOf(req), BigInt(String(req.query.obligation_id))));
  },

  /** POST /reminders/run { obligation_id } — check this obligation now (nothing is sent twice). */
  async run(req: Request, res: Response): Promise<void> {
    res.json(await reminderService.runFor(orgOf(req), BigInt(req.body.obligation_id)));
  },
};
