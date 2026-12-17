import { z } from 'zod';
import { paginationQuery } from '@/common/utils/pagination';
import { zId } from '@/common/validation/id-schema';
import { IMPORT_TYPES } from '@/modules/imports/import.fields';

export const RESULTS = ['DONE', 'PARTIAL', 'FAILED', 'CANCELLED', 'OPEN'] as const;
export const ROW_VIEWS = ['errors', 'open', 'duplicates', 'failed'] as const;

export const idParam = z.object({ id: zId() });
export const rowParam = z.object({ id: zId(), rowNo: z.coerce.number().int().min(1) });
export const typeParam = z.object({ type: z.enum(IMPORT_TYPES) });

/** Multipart field next to the file. */
export const uploadBody = z.object({ type: z.enum(IMPORT_TYPES) });

/** "ຈັບຄູ່ຖັນ": field → 0-based column (null = "ບໍ່ນຳເຂົ້າ"). */
export const mappingSchema = z.object({
  header_row: z.boolean(),
  mapping: z.record(z.string().max(40), z.number().int().min(0).max(59).nullable()),
});

export const rowsQuery = paginationQuery.extend({ view: z.enum(ROW_VIEWS) });

/** One row on the validate / duplicates steps: typed fixes, "ຂ້າມ", or the duplicate's choice. */
export const patchRowSchema = z
  .object({
    fixes: z.record(z.string().max(40), z.string().max(500)).optional(),
    ignored: z.boolean().optional(),
    action: z.enum(['SKIP', 'UPDATE', 'CREATE']).optional(),
  })
  .refine((v) => v.fixes !== undefined || v.ignored !== undefined || v.action !== undefined, { message: 'Nothing to change' });

/** "ຂ້າມທັງໝົດ / ປັບປຸງທັງໝົດ". */
export const duplicatesSchema = z.object({ action: z.enum(['SKIP', 'UPDATE']) });

/** "ຂ້ອຍກວດຕົວເລກແລ້ວ ແລະຮັບຮູ້ວ່າການປັບປຸງຈະທັບຄ່າເກົ່າ" must be ticked. */
export const commitSchema = z.object({ ack: z.literal(true) });

export const listImportsQuery = paginationQuery.extend({
  q: z.string().trim().min(1).max(120).optional(),
  type: z.enum(IMPORT_TYPES).optional(),
  result: z.enum(RESULTS).optional(),
});

export type MappingInput = z.infer<typeof mappingSchema>;
export type RowsQuery = z.infer<typeof rowsQuery>;
export type PatchRowInput = z.infer<typeof patchRowSchema>;
export type ListImportsQuery = z.infer<typeof listImportsQuery>;
export type RowView = (typeof ROW_VIEWS)[number];
