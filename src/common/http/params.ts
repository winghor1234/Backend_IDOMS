import type { Request } from 'express';
import { BadRequestError } from '@/common/errors';
import type { EntityId } from '@/common/validation/id-schema';

/**
 * Typed accessors for the request. Controllers read through these instead of reaching into
 * `req` directly, so the types have exactly one place to change.
 *
 * Why `idOf` exists: `validate()` REPLACES `req.params` with the zod-parsed object, so the
 * runtime value is whatever the schema produced — not the `string` that Express's
 * `ParamsDictionary` claims. Express's types cannot express that. This is the single
 * sanctioned place that assertion lives; it used to be duplicated as `as string` across 199
 * call sites in 45 controllers, where it silently outlived the schemas it was describing.
 */

/** Read a validated route param. Assumes the route declares it in `validate({ params })`. */
export function idOf(req: Request, name: string): EntityId {
  return req.params[name] as unknown as EntityId;
}

/**
 * Read a route param that is genuinely TEXT — a storage key, an opaque token, a draft uuid —
 * rather than an entity id.
 *
 * Needed as a distinct accessor because `idOf` now asserts to `bigint`. Several controllers
 * were reading text params through `idOf` (`image_key`, which its own schema validates as
 * `z.string().min(1)`); that was invisible while ids were strings and is a type error now.
 * Reaching for `idOf` on a non-id is the mistake this exists to prevent.
 *
 * A wildcard segment can arrive as an array, so those are rejoined into the original path.
 * A genuinely absent param throws rather than yielding `''`, which would otherwise sail on
 * as a lookup key that matches nothing.
 */
export function textOf(req: Request, name: string): string {
  const raw = req.params[name] as unknown as string | string[] | undefined;
  if (Array.isArray(raw)) return raw.join('/');
  if (typeof raw !== 'string') throw new BadRequestError(`Missing route parameter '${name}'`);
  return raw;
}

/** Active organization id from the resolved auth context. */
export function orgOf(req: Request) {
  return req.authContext!.organization.id;
}

/** Authenticated user id, or null on routes reachable without a principal. */
export function userOrNull(req: Request) {
  return req.auth?.userId ?? null;
}
