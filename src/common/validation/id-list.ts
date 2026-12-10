import { z } from 'zod';

/** `ids=1,2,3` in a query string (e.g. "export the ticked rows") → bigint[]. */
export const zIdCsv = () =>
  z
    .string()
    .regex(/^\d+(,\d+)*$/)
    .transform((s) => s.split(',').map(BigInt));
