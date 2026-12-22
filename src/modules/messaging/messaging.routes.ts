import { Router } from 'express';
import { broadcastWrites } from '@/common/realtime/data-changed';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, requirePermission, validate } from '@/common/middleware';
import { scopedById } from '@/modules/branches/branch-scope.middleware';
import { messagingController as c } from '@/modules/messaging/messaging.controller';
import {
  channelSettingsSchema,
  createMessageSchema,
  editMessageSchema,
  exportMessagesQuery,
  fixRecipientSchema,
  idParam,
  listMessagesQuery,
  recipientsQuery,
  retrySchema,
  ruleActiveSchema,
  ruleSchema,
  runRulesSchema,
  templateSchema,
  testChannelSchema,
  testTemplateSchema,
} from '@/modules/messaging/messaging.schema';

/**
 * Mounted at /api/v1/messaging — ການແຈ້ງເຕືອນ (SMS / Email to businesses, design `Ntf`).
 *   read:   messaging.read (every role)
 *   send:   messaging.send (ຝ່າຍຕິດຕາມພັນທະ, admin) — create / edit / cancel / retry / fix recipient
 *   manage: messaging.manage (admin) — templates, rules, channel settings
 */
export const messagingRoutes = Router();
messagingRoutes.use(broadcastWrites('messaging'));
messagingRoutes.use('/messages/:id', ...scopedById('message'));

const read = [authGuard, requirePermission('messaging.read')];
const send = [authGuard, requirePermission('messaging.send')];
const manage = [authGuard, requirePermission('messaging.manage')];
const byId = validate({ params: idParam });

messagingRoutes.get('/summary', ...read, asyncHandler(c.summary));
messagingRoutes.get('/messages', ...read, validate({ query: listMessagesQuery }), asyncHandler(c.list));
messagingRoutes.get('/messages/export.xlsx', ...read, validate({ query: exportMessagesQuery }), asyncHandler(c.exportXlsx));
messagingRoutes.get('/recipients', ...send, validate({ query: recipientsQuery }), asyncHandler(c.recipients));
messagingRoutes.post('/messages', ...send, validate({ body: createMessageSchema }), asyncHandler(c.create));
messagingRoutes.post('/messages/retry', ...send, validate({ body: retrySchema }), asyncHandler(c.retry));
messagingRoutes.get('/messages/:id', ...read, byId, asyncHandler(c.get));
messagingRoutes.patch('/messages/:id', ...send, validate({ params: idParam, body: editMessageSchema }), asyncHandler(c.edit));
messagingRoutes.post('/messages/:id/cancel', ...send, byId, asyncHandler(c.cancel));
messagingRoutes.post('/messages/:id/recipient', ...send, validate({ params: idParam, body: fixRecipientSchema }), asyncHandler(c.fixRecipient));

messagingRoutes.get('/templates', ...read, asyncHandler(c.templates));
messagingRoutes.post('/templates', ...manage, validate({ body: templateSchema }), asyncHandler(c.createTemplate));
messagingRoutes.post('/templates/test', ...manage, validate({ body: testTemplateSchema }), asyncHandler(c.testTemplate));
messagingRoutes.get('/templates/:id', ...read, byId, asyncHandler(c.template));
messagingRoutes.put('/templates/:id', ...manage, validate({ params: idParam, body: templateSchema }), asyncHandler(c.updateTemplate));
messagingRoutes.post('/templates/:id/copy', ...manage, byId, asyncHandler(c.copyTemplate));
messagingRoutes.delete('/templates/:id', ...manage, byId, asyncHandler(c.deleteTemplate));

messagingRoutes.get('/rules', ...read, asyncHandler(c.rules));
messagingRoutes.post('/rules', ...manage, validate({ body: ruleSchema }), asyncHandler(c.createRule));
// "ກວດດຽວນີ້" on an obligation: the people who chase it may trigger it.
messagingRoutes.post('/rules/run', ...send, validate({ body: runRulesSchema.required() }), asyncHandler(c.runRules));
messagingRoutes.put('/rules/:id', ...manage, validate({ params: idParam, body: ruleSchema }), asyncHandler(c.updateRule));
messagingRoutes.patch('/rules/:id', ...manage, validate({ params: idParam, body: ruleActiveSchema }), asyncHandler(c.setRuleActive));
messagingRoutes.delete('/rules/:id', ...manage, byId, asyncHandler(c.deleteRule));

messagingRoutes.get('/settings', ...read, asyncHandler(c.settings));
messagingRoutes.put('/settings', ...manage, validate({ body: channelSettingsSchema }), asyncHandler(c.saveSettings));
messagingRoutes.post('/settings/test', ...manage, validate({ body: testChannelSchema }), asyncHandler(c.testChannel));
