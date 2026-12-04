import compression from 'compression';
import helmet from 'helmet';
import type { RequestHandler } from 'express';


export const helmetMiddleware: RequestHandler = helmet({
  contentSecurityPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

/** Reduce any array-valued own keys of a plain object to their last element (last-wins). */
function collapseArrays(obj: Record<string, unknown>): void {
  for (const key of Object.keys(obj)) {
    const value = obj[key];
    if (Array.isArray(value)) obj[key] = value[value.length - 1];
  }
}

export const hppMiddleware: RequestHandler = (req, _res, next) => {
  if (req.query && typeof req.query === 'object') {
    const cleaned = { ...(req.query as Record<string, unknown>) };
    collapseArrays(cleaned);
    Object.defineProperty(req, 'query', { value: cleaned, writable: true, enumerable: true, configurable: true });
  }
  if (req.is('urlencoded') && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
    collapseArrays(req.body as Record<string, unknown>);
  }
  next();
};

export const compressionMiddleware: RequestHandler = compression();

/** Max JSON/urlencoded body size accepted by the body parsers. */
export const BODY_LIMIT = '1mb';
