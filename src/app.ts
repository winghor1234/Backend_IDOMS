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

  
  app.use(API_PREFIX, globalLimiter, auditContext, apiV1Router);

  // Fallthrough 404 + centralized error translation.
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
