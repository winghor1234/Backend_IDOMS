import type { CorsOptions } from 'cors';
import { env } from '@/config/env';
import { logger } from '@/config/logger';

/**
 * Env-driven allowlist. `credentials: true` (the SPA sends the httpOnly refresh
 * cookie + Bearer header), so we must echo a concrete origin — NEVER `*`. Requests
 * with no Origin header (curl, server-to-server, same-origin) are allowed through.
 */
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
    // Device/system info the SPA reports about itself for the sessions list. Omitting
    // these from the allowlist would fail the PREFLIGHT, not just drop the headers.
    'X-Client-App',
    'X-Client-Info',
    // Which language to resolve VENDOR-AUTHORED text into (see `contentLocale` middleware).
    // DEPLOY ORDERING: this entry must reach production BEFORE any frontend starts sending
    // the header — a browser that preflights an unlisted header fails the whole request, so
    // shipping a portal first would take the API down for every cross-origin caller.
    'X-Content-Locale',
  ],
  exposedHeaders: ['X-Request-Id'],
  maxAge: 600,
};
