import type { RequestHandler } from 'express';
// Leaf import: this runs on every request including the open probes, and the barrel
// would drag Prisma in behind it for a function that only splits a string.
import { normalizeContentLocale } from '@/common/locale/locales';
import { setRequestContentLocale } from '@/common/utils/requestContext';

/**
 * Reads the CONTENT locale off a request — the language the caller wants entity text
 * (a category name, a product description) resolved into.
 *
 * Distinct from every other locale signal in the codebase, and deliberately so:
 *   - `Session.client_locale` is untrusted telemetry about a device.
 *   - `MePreferences.locale` / `Organization.locale` are DISPLAY defaults, and drive the
 *     language a person's EMAIL is written in (`infra/notify/locale.ts`).
 *   - This is a per-REQUEST ask about vendor-authored content, which is why it is a header
 *     rather than a stored preference: the same user, signed in once, browses in Thai
 *     and edits content in Lao.
 *
 * Header first, `?locale=` second — the header is what every SPA sends (`fetcher.ts`), and
 * the query param exists for links and curl. Unknown or
 * absent leaves `req.contentLocale` undefined, which every resolver reads as "use the
 * organization's base language" — i.e. exactly the behaviour that shipped before this.
 *
 * No I/O: the base-language lookup needs an org, which only `authGuard` can supply, so it
 * happens in the resolver rather than here. This must stay cheap — it runs on every route,
 * including the open probes.
 *
 * Placed after `hppMiddleware` so a repeated `?locale=` has already been collapsed to a
 * single value, and before the router so it reads the RAW query — `validate()` replaces
 * `req.query` with the zod-parsed value, which strips keys no route schema declares.
 */
export const contentLocale: RequestHandler = (req, _res, next) => {
  const header = req.headers['x-content-locale'];
  const fromHeader = Array.isArray(header) ? header[0] : header;
  const raw = req.query?.locale;
  const fromQuery = typeof raw === 'string' ? raw : undefined;

  // `normalizeContentLocale`, not `normalizeLocale`: this is a CONTENT locale, so it must
  // admit any catalog language a tenant may have enabled (`ja`) and must not flatten a
  // script subtag (`zh-Hant` -> `zh` would serve Simplified where Traditional was asked
  // for). Whether the ORG actually enabled it is checked in `contentScope`, which is the
  // first place an organization is in scope — this middleware runs before tenant
  // resolution on every route, guest ones included.
  const locale =
    normalizeContentLocale(fromHeader) ?? normalizeContentLocale(fromQuery) ?? undefined;
  req.contentLocale = locale;
  // Also published into the AsyncLocalStorage request store, so a mapper several levels deep
  // in a service can resolve without `req` being threaded through it. `req`
  // stays the preferred source where a handler already has it — it also carries the loaded
  // organization, which makes the base-locale lookup free.
  setRequestContentLocale(locale);
  next();
};
