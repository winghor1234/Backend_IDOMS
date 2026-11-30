/**
 * Response envelope. The frontends were built against the original Python backend and expect `{ success, message, data }` (NOT the boilerplate's bare
 * object style). List endpoints nest `data: { items, pagination }`; some detail endpoints
 * nest `data: { item }`. These helpers are the single source of that shape for the module.
 */

export interface Envelope<T> {
  success: true;
  message: string;
  data: T;
}

/** `{ success, message, data }` — the default single-payload envelope. */
export function ok<T>(data: T, message = 'Success'): Envelope<T> {
  return { success: true, message, data };
}

/** `{ success, message, data: { item } }` — used by detail endpoints that wrap in `item`. */
export function okItem<T>(item: T, message = 'Success'): Envelope<{ item: T }> {
  return { success: true, message, data: { item } };
}

/** `{ success, message, data: { ok: true } }` — used by delete endpoints. */
export function okDeleted(message = 'Deleted'): Envelope<{ ok: true }> {
  return { success: true, message, data: { ok: true } };
}

export interface PaginationInfo {
  total: number;
  page: number;
  limit: number;
  pages: number;
  offset: number;
  has_next: boolean;
  has_prev: boolean;
}

export interface PageData<T> {
  items: T[];
  pagination: PaginationInfo;
}

/** Build the `pagination` block the frontends read (`page` is 1-indexed). */
export function buildPagination(total: number, page: number, limit: number): PaginationInfo {
  const safeLimit = limit > 0 ? limit : 1;
  const safePage = page > 0 ? page : 1;
  const pages = total > 0 ? Math.ceil(total / safeLimit) : 1;
  const offset = (safePage - 1) * safeLimit;
  return {
    total,
    page: safePage,
    limit: safeLimit,
    pages,
    offset,
    has_next: offset + safeLimit < total,
    has_prev: safePage > 1,
  };
}

/** `{ success, message, data: { items, pagination } }` — the list envelope. */
export function paginated<T>(
  items: T[],
  total: number,
  page: number,
  limit: number,
  message = 'Success',
): Envelope<PageData<T>> {
  return ok({ items, pagination: buildPagination(total, page, limit) }, message);
}
