import type { Request, Response } from 'express';
import { dataScopeOf } from '@/modules/branches/branch-scope.middleware';
import { orgOf, queryOf, userOf } from '@/common/http/auth-context';
import { idOf } from '@/common/http/params';
import { sendXlsx } from '@/common/utils/xlsx';
import { extensionService } from '@/modules/extensions/extension.service';
import type { ExtensionFilters, ExtensionOptionsQuery, ListExtensionsQuery } from '@/modules/extensions/extension.schema';

export const extensionsController = {
  /** GET /extensions */
  async list(req: Request, res: Response): Promise<void> {
    res.json(await extensionService.list(orgOf(req), await dataScopeOf(req), queryOf<ListExtensionsQuery>(req)));
  },

  /** GET /extensions/options */
  async options(req: Request, res: Response): Promise<void> {
    res.json(await extensionService.options(orgOf(req), await dataScopeOf(req), queryOf<ExtensionOptionsQuery>(req).q));
  },

  /** GET /extensions/export.xlsx */
  async exportXlsx(req: Request, res: Response): Promise<void> {
    await sendXlsx(res, await extensionService.exportXlsx(orgOf(req), await dataScopeOf(req), queryOf<ExtensionFilters>(req)));
  },

  /** GET /extensions/:id */
  async get(req: Request, res: Response): Promise<void> {
    res.json(await extensionService.get(orgOf(req), idOf(req, 'id')));
  },

  /** POST /extensions */
  async create(req: Request, res: Response): Promise<void> {
    res.status(201).json(await extensionService.create(orgOf(req), userOf(req), req.body));
  },

  /** POST /extensions/:id/submit */
  async submit(req: Request, res: Response): Promise<void> {
    res.json(await extensionService.submit(orgOf(req), userOf(req), idOf(req, 'id')));
  },
};
