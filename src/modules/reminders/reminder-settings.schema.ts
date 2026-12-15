import { z } from 'zod';
import {
  RULE_CHANNELS,
  RULE_OFFSETS,
  type RuleOffset,
  TEMPLATE_CODES,
} from '@/modules/reminders/reminder-settings.rules';

const offset = z
  .number()
  .int()
  .refine((n): n is RuleOffset => (RULE_OFFSETS as readonly number[]).includes(n), 'Unknown reminder point');

/** PUT /reminders/rules — "ບັນທຶກການຕັ້ງຄ່າ". */
export const reminderRulesSchema = z.object({
  rules: z
    .array(
      z.object({
        offset_days: offset,
        is_active: z.boolean(),
        channels: z.array(z.enum(RULE_CHANNELS)).max(RULE_CHANNELS.length),
        template_code: z.enum(TEMPLATE_CODES),
      }),
    )
    .min(1)
    .max(RULE_OFFSETS.length),
});
export type ReminderRulesInput = z.infer<typeof reminderRulesSchema>;
