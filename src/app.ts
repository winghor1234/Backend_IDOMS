// FIRST import, and load-bearing: entity ids are BigInt, and `JSON.stringify` throws on a
// bigint. This teaches it to emit a decimal string, so `res.json` and the request logger keep
// working. Must run before anything serializes a response. See the module for the full note.
import '@/common/utils/bigint-json';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Express } from 'express';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import { env } from '@/config/env';
import { API_PREFIX } from '@/config/constants';
import { corsOptions } from '@/config/cors';
import { setupSwagger } from '@/config/swagger';
import {
  BODY_LIMIT,
  auditContext,
  compressionMiddleware,
  contentLocale,
  errorHandler,
  globalLimiter,
  helmetMiddleware,
  hppMiddleware,
  httpLogger,
  metricsHandler,
  metricsMiddleware,
  notFoundHandler,
  requestId,
} from '@/common/middleware';
import { apiV1Router } from '@/api';
import { healthRoutes } from '@/modules/health/health.routes';
import { rootRoutes } from '@/modules/root/root.routes';

/**
 * Builds and wires the Express app. Middleware ORDER matters and reads top-down:
 * correlate + measure + log → secure + parse → probes/docs (open) → global rate
 * limit + versioned API → 404 → error handler (always last).
 */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  // One proxy hop (nginx) → trust it so req.ip / rate limiting see the real client.
  app.set('trust proxy', 1);
  // Express 5 defaults the query parser to 'simple' (flat keys); set it explicitly.
  // Repeated keys are collapsed by the param-pollution guard (see security.ts).
  app.set('query parser', 'simple');

  // Correlation, metrics, structured request logs.
  app.use(requestId);
  app.use(metricsMiddleware);
  app.use(httpLogger);

  // Security & body parsing.
  app.use(helmetMiddleware);
  app.use(cors(corsOptions));
  app.use(compressionMiddleware);
  app.use(express.json({ limit: BODY_LIMIT }));
  app.use(express.urlencoded({ extended: false, limit: BODY_LIMIT }));
  app.use(cookieParser());
  app.use(hppMiddleware);
  // Which language vendor-authored text should resolve into. Header/query only, no I/O —
  // see the middleware for why this is per-request and not a stored preference. Sits after
  // `hpp` so a repeated `?locale=` is already collapsed, and ahead of every router so it
  // reads the raw query before `validate()` strips undeclared keys.
  app.use(contentLocale);

  // Root landing page — system info (browser) or JSON service index (API clients).
  app.use(rootRoutes);

  // Open probes + metrics (unauthenticated, not under /api/v1, not rate-limited).
  app.use(healthRoutes);
  app.get('/metrics', metricsHandler);

  // Serve locally-stored uploads (local driver only; S3 uses presigned URLs).
  if (env.STORAGE_DRIVER === 'local') {
    app.use('/uploads', express.static(env.UPLOAD_DIR, { index: false, maxAge: '1h' }));
  }

  // Country flags, one SVG per ISO 3166-1 alpha-2 code. A repo asset, not tenant data, so this
  // mount is unconditional (unlike /uploads above, it doesn't depend on STORAGE_DRIVER): 250
  // files that change when the world changes, never per tenant, so they are cached hard and
  // never touch `/uploads`. `common/geo/countries.ts` is the index into them.
  app.use(
    '/static/flags',
    express.static(resolve(dirname(fileURLToPath(import.meta.url)), '../assets/images/flags'), {
      index: false,
      maxAge: '30d',
      immutable: true,
    }),
  );

  // API docs.
  setupSwagger(app);

  // Coarse global rate limit, an audit buffer, then the versioned API. `auditContext`
  // sits here rather than at the top so probes, docs and static uploads never open one;
  // it must wrap the whole API, because the buffer has to exist before any service runs.
  app.use(API_PREFIX, globalLimiter, auditContext, apiV1Router);

  // Fallthrough 404 + centralized error translation.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
