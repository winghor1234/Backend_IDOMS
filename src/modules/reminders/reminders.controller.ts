import type { Request, Response } from 'express';
import { orgOf, userOf } from '@/common/http/auth-context';
import { reminderService } from '@/modules/reminders/reminder.service';
import { reminderSettingsService } from '@/modules/reminders/reminder-settings.service';
import type { ReminderRulesInput } from '@/modules/reminders/reminder-settings.schema';

export const remindersController = {
  /** GET /reminders?obligation_id= — what was sent (or skipped) for one obligation. */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await reminderService.listFor(orgOf(req), BigInt(String(req.query.obligation_id))));
  },

  /** POST /reminders/run { obligation_id } — check this obligation now (nothing is sent twice). */
  async run(req: Request, res: Response): Promise<void> {
    res.json(await reminderService.runFor(orgOf(req), BigInt(req.body.obligation_id)));
  },

  /** GET /reminders/rules — ຕັ້ງຄ່າການເຕືອນ (points, wordings and their previews). */
  async rules(req: Request, res: Response): Promise<void> {
    res.json(await reminderSettingsService.get(orgOf(req)));
  },

  /** PUT /reminders/rules */
  async saveRules(req: Request, res: Response): Promise<void> {
    const body = req.body as ReminderRulesInput;
    res.json(await reminderSettingsService.save(orgOf(req), userOf(req), body.rules));
  },
};
