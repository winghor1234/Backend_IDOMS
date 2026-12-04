import type { Request } from 'express';

/** The signed-in organization. Only for routes behind `authGuard`. */
export const orgOf = (req: Request): bigint => req.authContext!.organization.id;

/** The signed-in user. Only for routes behind `authGuard`. */
export const userOf = (req: Request): bigint => req.authContext!.user.id;

/** The query after `validate({ query })` parsed and coerced it (Express still types it as raw strings). */
export const queryOf = <T>(req: Request): T => req.query as unknown as T;
