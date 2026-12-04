import type { RequestHandler } from 'express';
// Leaf import: this runs on every request including the open probes, and the barrel
// would drag Prisma in behind it for a function that only splits a string.
import { normalizeContentLocale } from '@/common/locale/locales';
import { setRequestContentLocale } from '@/common/utils/requestContext';


export const contentLocale: RequestHandler = (req, _res, next) => {
  const header = req.headers['x-content-locale'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const raw = req.query?.locale;
  const fromQuery = typeof raw === 'string' ? raw : undefined;


  const locale =
    normalizeContentLocale(fromHeader) ?? normalizeContentLocale(fromQuery) ?? undefined;
  req.contentLocale = locale;
  setRequestContentLocale(locale);
  next();
};
