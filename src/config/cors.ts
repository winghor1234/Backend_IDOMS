import type { CorsOptions } from 'cors';
import { env } from '@/config/env';
import { logger } from '@/config/logger';

const allowlist = new Set(env.ALLOWED_ORIGINS);

export const corsOptions: CorsOptions = {
  origin(origin, callback) {
    if (!origin || allowlist.has(origin)) {
      callback(null, true);
      return;
    }
    logger.warn({ origin }, 'CORS: blocked origin');
    callback(new Error(`Origin not allowed by CORS: ${origin}`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Request-Id',
    'X-Client-App',
    'X-Client-Info',
    'X-Content-Locale',
  ],
  exposedHeaders: ['X-Request-Id'],
  maxAge: 600,
};
