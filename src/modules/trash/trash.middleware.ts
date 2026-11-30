import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { requirePermission } from '@/access';
import { BadRequestError } from '@/common/errors';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { TRASH_RESOURCES, type TrashResourceKey } from './trash.registry';

export type TrashCapability = 'view' | 'restore' | 'permanent';

/**
 * Umbrella codes, already seeded and granted to Owner/Admin/Manager but wired to nothing
 * until now. Member holds neither, which is the right default: an analyst may look, not undo a
 * manager's cleanup.
 */
const CAPABILITY_CODE: Record<Exclude<TrashCapability, 'view'>, string> = {
  restore: 'modules.restore',
  permanent: 'modules.permanent_delete',
};

/**
 * Permission gate for the trash routes.
 *
 * The resource is a request parameter, so the code cannot be a literal the way it is on
 * every other route in this codebase — it is resolved from the registry per request. Both
 * checks must pass: the OWNING module's code (you may not see the trash of a module you
 * cannot see) AND the umbrella capability (you may undo / you may destroy).
 *
 * Each check delegates to the standard `requirePermission`, so the same policy → branch →
 * RBAC chain applies and the per-request permission cache is shared between the two calls.
 */
export function requireTrashPermission(capability: TrashCapability): RequestHandler {
  return asyncHandler(async (req: Request, res: Response, next: NextFunction) => {
    const key = resourceKeyOf(req);
    const codes = [TRASH_RESOURCES[key].modulePermission];
    if (capability !== 'view') codes.push(CAPABILITY_CODE[capability]);

    for (const code of codes) await runGuard(requirePermission(code), req, res);
    next();
  });
}

/**
 * Read the resource key from wherever this route carries it. `validate()` has already
 * replaced `req.query`/`req.body` with the parsed object, so an unknown key cannot reach
 * here — but a route wired without validation would, and a bad lookup must not become an
 * unhandled `undefined.modulePermission`.
 */
function resourceKeyOf(req: Request): TrashResourceKey {
  const source = (req.method === 'GET' ? req.query : req.body) as
    { resource?: unknown } | undefined;
  const key = source?.resource;
  if (typeof key !== 'string' || !(key in TRASH_RESOURCES)) {
    throw new BadRequestError('Unknown trash resource');
  }
  return key as TrashResourceKey;
}

/** Run a RequestHandler as a promise so several can be awaited in sequence. */
function runGuard(handler: RequestHandler, req: Request, res: Response): Promise<void> {
  return new Promise((resolve, reject) => {
    handler(req, res, (err?: unknown) => (err ? reject(err) : resolve()));
  });
}
