import type { Request, RequestHandler } from 'express';
import { can, ensureAuthContext } from '@/access';
import { ForbiddenError, ValidationError } from '@/common/errors';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { barcodeShapeIssue } from '@/common/barcode/barcode-shape';
import { usersRepository } from './users.repository';

/**
 * Guard for the one staff field that is not an ordinary attribute: `barcode`.
 *
 * Two rules, both keyed off one question — DID THE BARCODE ACTUALLY CHANGE:
 *
 *   1. Permission. Changing a staff member's barcode requires `platform.users.barcode` on top
 *      of `platform.users.manage`/`platform.users.invite`. Split out because this barcode is
 *      the scan key a badge scanner resolves to a PERSON — a wrong one silently re-points a
 *      scan to someone else, a different blast radius from editing a staff title or note.
 *
 *   2. Shape. Uses the shared `barcodeShapeIssue` (`common/barcode/barcode-shape`) — the rule
 *      (reject a malformed EAN-13/UPC-A check digit, accept everything else, including a short
 *      internal reference) is not specific to any one resource.
 *
 * Why "changed?" and not "is `barcode` present?": the staff form resubmits the whole profile on
 * every save. Gating on presence would 403 an ordinary edit for anyone without the new code.
 *
 * `:id` on every route this guards is a USER id (this module's convention — see
 * `users.routes.ts`), not a membership id, so the lookup goes through
 * `findBarcodeOnlyByUserId`, not a raw membership id lookup.
 *
 * Runs AFTER `validate()`, which is what replaces `req.body` with the parsed value.
 */

/** `''`, whitespace and `null` all mean "no barcode" — matched to `users.service`'s write. */
function normalizeBarcode(value: string | null | undefined): string | null {
  return (value ?? '').trim() || null;
}

/** The stored barcode of the member this request targets (by USER id), or null on a create. */
async function currentBarcode(req: Request, orgId: bigint): Promise<string | null> {
  const userId = req.params.id as unknown as bigint | undefined;
  if (userId === undefined) return null;
  const row = await usersRepository.findBarcodeOnlyByUserId(orgId, userId);
  return normalizeBarcode(row?.barcode);
}

/** Throws the same shape `validate()` produces, so the SPA parser is unchanged. */
function assertBarcodeShape(barcode: string | null): void {
  const reason = barcodeShapeIssue(barcode);
  if (reason === null) return;
  throw new ValidationError(reason, [{ loc: ['body', 'barcode'], msg: reason, type: 'custom' }]);
}

/**
 * `requireBarcodeWrite('platform.users.barcode')` — see the file header. A request whose body
 * carries no `barcode` key, or carries one equal to what is already stored, passes untouched.
 */
export function requireBarcodeWrite(code: string): RequestHandler {
  return asyncHandler(async (req, _res, next) => {
    const body = req.body as { barcode?: string | null } | undefined;
    if (!body || body.barcode === undefined) return next();

    const incoming = normalizeBarcode(body.barcode);
    const ctx = await ensureAuthContext(req);
    if (incoming === (await currentBarcode(req, ctx.organization.id))) return next();

    const decision = await can({ ctx, permission: code });
    if (!decision.allowed) throw new ForbiddenError(`Permission denied: ${code}`);
    assertBarcodeShape(incoming);
    next();
  });
}
