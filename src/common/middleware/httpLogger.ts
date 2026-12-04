import type { Request, Response } from 'express';
import pinoHttp from 'pino-http';
import { env } from '@/config/env';
import { logger } from '@/config/logger';


const MAX_BODY_CHARS = 2_000;

/** Log the request body only in dev (redacted by the logger), size-capped. */
function serializeBody(body: unknown): unknown {
  if (!env.isDev || body == null) return undefined;
  if (typeof body === 'object' && Object.keys(body as object).length === 0) return undefined;
  const size = JSON.stringify(body)?.length ?? 0;
  return size > MAX_BODY_CHARS ? { _truncated: true, bytes: size } : body;
}

/** pino-http hands custom serializers the wrapped request; the raw Express request is on `.raw`. */
type WrappedReq = { raw?: Request } & Pick<Request, 'method' | 'url' | 'headers'>;

export const httpLogger = pinoHttp({
  logger,
  genReqId: (req) => (req as { id?: string }).id ?? '',
  autoLogging: {
    ignore: (req) => req.url === '/healthz' || req.url === '/readyz' || req.url === '/metrics',
  },
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },

  customProps: (req) => {
    const body = serializeBody((req as unknown as Request).body);
    const requestId = (req as { id?: string }).id;
    return body === undefined ? { requestId } : { requestId, body };
  },

  serializers: {
    req: (req: WrappedReq) => {
      const raw = req.raw;
      return {
        method: raw?.method ?? req.method,
        // Path only — the redacted `query` field carries params, so a secret in the
        // query string (e.g. ?token=…) can't leak through the raw URL.
        url: (raw?.originalUrl ?? raw?.url ?? req.url ?? '').split('?')[0],
        query: raw?.query,
        ip: raw?.ip ?? raw?.socket?.remoteAddress,
        userAgent: (raw?.headers ?? req.headers)['user-agent'],
      };
    },
    res: (res: Response) => ({ statusCode: res.statusCode }),
  },
});
