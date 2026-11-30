import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * Per-request correlation context, propagated via AsyncLocalStorage so any code
 * deep in a service can log the request id without threading it through every
 * signature. Populated by the `requestId` middleware.
 */
interface RequestStore {
  requestId: string;
  /**
   * Which language to resolve VENDOR-AUTHORED text into. Added by the `contentLocale`
   * middleware, which runs LATER in the chain than `requestId` and therefore mutates the
   * store rather than creating one.
   *
   * Here for exactly the reason `requestId` is: a list resolves translations several
   * mappers deep, and threading a locale through every `toItem`/`toItems`/builder signature
   * would be a large edit to working code for a value that is constant for the whole
   * request.
   */
  contentLocale?: string;
}

const als = new AsyncLocalStorage<RequestStore>();

export function runWithRequestContext<T>(store: RequestStore, fn: () => T): T {
  return als.run(store, fn);
}

export function getRequestId(): string | undefined {
  return als.getStore()?.requestId;
}

/** Set by the `contentLocale` middleware. No-op outside a request (jobs, seeds, tests). */
export function setRequestContentLocale(locale: string | undefined): void {
  const store = als.getStore();
  if (store) store.contentLocale = locale;
}

/** Undefined outside a request, or when the caller asked for no particular language. */
export function getRequestContentLocale(): string | undefined {
  return als.getStore()?.contentLocale;
}
