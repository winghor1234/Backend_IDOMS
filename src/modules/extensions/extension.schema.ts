import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { EXTENSION_TYPES } from '@/modules/obligations/obligation.rules';
import { EXTENSION_TABS } from '@/modules/extensions/extension.rules';

export const extensionIdParam = z.object({ id: zId() });

const filters = z.object({
  status: z.enum(EXTENSION_TABS).optional(),
  q: z.string().trim().min(1).max(120).optional(),
  type: z.enum(EXTENSION_TYPES).optional(),
});
export type ExtensionFilters = z.infer<typeof filters>;

/** GET /extensions — the design's tabs, search and type filter. */
export const listExtensionsQuery = filters.extend(paginationQuery.shape);
export type ListExtensionsQuery = z.infer<typeof listExtensionsQuery>;

/** GET /extensions/options — obligations a request can be filed on ("ເລືອກພັນທະ"). */
export const extensionOptionsQuery = z.object({ q: z.string().trim().min(1).max(120).optional() });
export type ExtensionOptionsQuery = z.infer<typeof extensionOptionsQuery>;
