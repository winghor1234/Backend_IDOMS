import { jest } from '@jest/globals';
import type { NextFunction, Request, Response } from 'express';

/**
 * The trap this guard exists to avoid: gate on the PRESENCE of the `barcode` key and every
 * ordinary staff-profile save 403s, because the form resubmits the whole profile — unchanged
 * barcode included — on every save. `barcodeShapeIssue` itself is not re-tested here: this
 * guard imports the real one from `common/barcode/barcode-shape`, whose cases live in
 * `barcode-shape.test.ts`.
 *
 * `:id` on every route this guards is a USER id (this module's convention), so the lookup goes
 * through `findBarcodeOnlyByUserId`, keyed on `req.params.id` — not a membership id.
 */

const can = jest.fn<() => Promise<{ allowed: boolean }>>(async () => ({ allowed: true }));
const findBarcodeOnlyByUserId = jest.fn<() => Promise<{ barcode: string | null } | null>>(async () => null);

jest.unstable_mockModule('@/access', () => ({
  can,
  ensureAuthContext: jest.fn(async () => ({ organization: { id: 1n } })),
}));

jest.unstable_mockModule('@/modules/users/users.repository', () => ({
  usersRepository: { findBarcodeOnlyByUserId },
}));

const { requireBarcodeWrite } = await import('@/modules/users/users.barcode-guard');

const PERM = 'platform.users.barcode';

/** Drive the guard once and report what reached `next` — an error, or nothing. */
async function run(opts: {
  body: unknown;
  /** Absent = an invite (create); present = a profile update against a stored barcode. */
  stored?: string | null;
  allowed?: boolean;
}): Promise<unknown> {
  can.mockResolvedValue({ allowed: opts.allowed ?? true });
  const isUpdate = opts.stored !== undefined;
  findBarcodeOnlyByUserId.mockResolvedValue(isUpdate ? { barcode: opts.stored ?? null } : null);

  const req = {
    body: opts.body,
    params: isUpdate ? { id: 42n } : {},
  } as unknown as Request;

  let received: unknown = 'NOT_CALLED';
  const next = ((err?: unknown) => {
    received = err;
  }) as NextFunction;

  await requireBarcodeWrite(PERM)(req, {} as Response, next);
  // asyncHandler resolves the handler's promise before forwarding a rejection.
  await new Promise((resolve) => setImmediate(resolve));
  return received;
}

describe('requireBarcodeWrite (staff)', () => {
  beforeEach(() => {
    can.mockClear();
    findBarcodeOnlyByUserId.mockClear();
  });

  it('passes a body that carries no barcode key at all, without checking the permission', async () => {
    expect(await run({ body: { staff_title: 'Barista' }, stored: '8850001' })).toBeUndefined();
    expect(can).not.toHaveBeenCalled();
    expect(findBarcodeOnlyByUserId).not.toHaveBeenCalled();
  });

  it('passes an unchanged barcode — the profile form resubmits it on every ordinary save', async () => {
    expect(await run({ body: { barcode: '8850001' }, stored: '8850001', allowed: false })).toBeUndefined();
    expect(can).not.toHaveBeenCalled();
  });

  it('treats empty string, whitespace and null as the same "no barcode" value', async () => {
    expect(await run({ body: { barcode: '' }, stored: null, allowed: false })).toBeUndefined();
    expect(await run({ body: { barcode: '   ' }, stored: null, allowed: false })).toBeUndefined();
    expect(await run({ body: { barcode: null }, stored: null, allowed: false })).toBeUndefined();
    expect(can).not.toHaveBeenCalled();
  });

  it('rejects a real change from a caller without the permission', async () => {
    const err = await run({ body: { barcode: '8850002' }, stored: '8850001', allowed: false });
    expect(err).toMatchObject({ statusCode: 403, code: 'forbidden' });
    expect(can).toHaveBeenCalled();
  });

  it('rejects CLEARING a barcode without the permission — removing a scan key is a change', async () => {
    const err = await run({ body: { barcode: null }, stored: '8850001', allowed: false });
    expect(err).toMatchObject({ statusCode: 403 });
  });

  it('allows a real change from a caller who holds the permission', async () => {
    expect(await run({ body: { barcode: 'STAFF-042' }, stored: '8850001' })).toBeUndefined();
  });

  it('gates an invite that supplies a barcode, and lets one without through', async () => {
    expect(await run({ body: { barcode: 'STAFF-042' }, allowed: false })).toMatchObject({ statusCode: 403 });
    expect(await run({ body: { staff_title: 'Barista' }, allowed: false })).toBeUndefined();
    expect(await run({ body: { barcode: null }, allowed: false })).toBeUndefined();
  });

  it('rejects a malformed EAN-13 from a permitted caller (shape checked only after permission)', async () => {
    const err = await run({ body: { barcode: '1234567890123' }, stored: '8850001' });
    expect(err).toMatchObject({ statusCode: 422, code: 'validation_error' });
  });
});
