import { z } from 'zod';

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (v) => /[A-Za-z]/.test(v) && /\d/.test(v),
    'Password must include at least one letter and one digit',
  );
