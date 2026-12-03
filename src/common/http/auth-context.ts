import type { Request } from 'express';

/** The signed-in organization. Only for routes behind `authGuard`. */
export const orgOf = (req: Request): bigint => req.authContext!.organization.id;

/** The signed-in user. Only for routes behind `authGuard`. */
export const userOf = (req: Request): bigint => req.authContext!.user.id;
