import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { channelService } from '@/modules/messaging/channel.service';
import { messageReportService } from '@/modules/messaging/message-report.service';
import { messageService } from '@/modules/messaging/message.service';
import type {
  ChannelSettingsInput,
  CreateMessageInput,
  EditMessageInput,
  FixRecipientInput,
  ListMessagesQuery,
  MessageFilters,
  RecipientsQuery,
  RuleInput,
  TemplateInput,
  TestChannelInput,
  TestTemplateInput,
} from '@/modules/messaging/messaging.schema';
import { recipientService } from '@/modules/messaging/recipient.service';
import { ruleService } from '@/modules/messaging/rule.service';
import { templateService } from '@/modules/messaging/template.service';

const id = (req: Request) => idOf(req, 'id');

export const messagingController = {
  // ─── Messages ──────────────────────────────────────────────────────────────
  async summary(req: Request, res: Response): Promise<void> {
    res.json(await messageReportService.summary(orgOf(req), await dataScopeOf(req)));
  },
  async list(req: Request, res: Response): Promise<void> {
    res.json(await messageService.list(orgOf(req), await dataScopeOf(req), queryOf<ListMessagesQuery>(req)));
  },
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await messageReportService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<MessageFilters>(req)));
  },
  async recipients(req: Request, res: Response): Promise<void> {
    res.json(await recipientService.preview(orgOf(req), await dataScopeOf(req), queryOf<RecipientsQuery>(req)));
  },
  async get(req: Request, res: Response): Promise<void> {
    res.json(await messageService.get(orgOf(req), id(req)));
  },
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await messageService.create(orgOf(req), userOf(req), await dataScopeOf(req), req.body as CreateMessageInput));
  },
  async edit(req: Request, res: Response): Promise<void> {
    res.json(await messageService.edit(orgOf(req), userOf(req), id(req), req.body as EditMessageInput));
  },
  async cancel(req: Request, res: Response): Promise<void> {
    res.json(await messageService.cancel(orgOf(req), userOf(req), id(req)));
  },
  async retry(req: Request, res: Response): Promise<void> {
    res.json(await messageService.retry(orgOf(req), userOf(req), await dataScopeOf(req), (req.body as { ids: bigint[] }).ids));
  },
  async fixRecipient(req: Request, res: Response): Promise<void> {
    res.json(await messageService.fixRecipient(orgOf(req), userOf(req), id(req), req.body as FixRecipientInput));
  },

  // ─── Templates ─────────────────────────────────────────────────────────────
  async templates(req: Request, res: Response): Promise<void> {
    res.json({ items: await templateService.list(orgOf(req)) });
  },
  async template(req: Request, res: Response): Promise<void> {
    res.json(await templateService.get(orgOf(req), id(req)));
  },
  async createTemplate(req: Request, res: Response): Promise<void> {
    res.status(201).json(await templateService.create(orgOf(req), userOf(req), req.body as TemplateInput));
  },
  async updateTemplate(req: Request, res: Response): Promise<void> {
    res.json(await templateService.update(orgOf(req), userOf(req), id(req), req.body as TemplateInput));
  },
  async copyTemplate(req: Request, res: Response): Promise<void> {
    res.status(201).json(await templateService.copy(orgOf(req), userOf(req), id(req)));
  },
  async deleteTemplate(req: Request, res: Response): Promise<void> {
    await templateService.remove(orgOf(req), userOf(req), id(req));
    res.status(204).end();
  },
  async testTemplate(req: Request, res: Response): Promise<void> {
    res.json(await templateService.test(orgOf(req), userOf(req), req.body as TestTemplateInput));
  },

  // ─── Rules ─────────────────────────────────────────────────────────────────
  async rules(req: Request, res: Response): Promise<void> {
    res.json({ items: await ruleService.list(orgOf(req)) });
  },
  async createRule(req: Request, res: Response): Promise<void> {
    res.status(201).json(await ruleService.create(orgOf(req), userOf(req), req.body as RuleInput));
  },
  async updateRule(req: Request, res: Response): Promise<void> {
    res.json(await ruleService.update(orgOf(req), userOf(req), id(req), req.body as RuleInput));
  },
  async setRuleActive(req: Request, res: Response): Promise<void> {
    res.json(await ruleService.setActive(orgOf(req), userOf(req), id(req), (req.body as { is_active: boolean }).is_active));
  },
  async deleteRule(req: Request, res: Response): Promise<void> {
    await ruleService.remove(orgOf(req), id(req));
    res.status(204).end();
  },
  async runRules(req: Request, res: Response): Promise<void> {
    res.json(await ruleService.runFor(orgOf(req), (req.body as { obligation_id: bigint }).obligation_id));
  },

  // ─── Channel settings ──────────────────────────────────────────────────────
  async settings(req: Request, res: Response): Promise<void> {
    res.json(await channelService.view(orgOf(req)));
  },
  async saveSettings(req: Request, res: Response): Promise<void> {
    res.json(await channelService.save(orgOf(req), userOf(req), req.body as ChannelSettingsInput));
  },
  async testChannel(req: Request, res: Response): Promise<void> {
    res.json(await channelService.test(orgOf(req), req.body as TestChannelInput));
  },
};
