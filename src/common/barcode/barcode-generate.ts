import crypto from 'node:crypto';

/**
 * Minting a scan code for a record the operator saved without one.
 *
 * Every module treats `barcode` as optional and stores a blank one as NULL, which leaves the
 * row unscannable and invisible to the label exporter (it skips any record with no barcode).
 * Generating one on create closes that hole for every client at once — the portal, the Excel
 * importers and any direct API caller — because it sits in the service layer rather than in
 * one form.
 *
 * WHY PREFIX '2': GS1 reserves the leading digit `2` for restricted circulation — codes that
 * are only meaningful inside one shop. A generated value therefore can never collide with a
 * real manufacturer's global GS1 code, so scanning a manufacturer's carton will never resolve
 * to a locally-minted record. It also keeps the value a genuine EAN-13, so ordinary retail hardware
 * reads it and `barcodeShapeIssue` accepts it unchanged.
 */

/** '2' is GS1's restricted-circulation (in-store) range — see the file header. */
const INTERNAL_PREFIX = '2';

/** Digits AFTER the fixed prefix and BEFORE the check digit: 13 - 1 - 1 = 11 → a 10^11 space. */
const RANDOM_DIGITS = 11;

/**
 * EAN-13 check digit over the first TWELVE digits.
 *
 * The 13th digit IS the check digit and must not feed its own checksum — `barcode-shape.ts`
 * carries the same function for verifying, and the two must agree or every generated code is
 * rejected by the guard that is supposed to pass it.
 */
export function ean13CheckDigit(d12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(d12[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * One candidate EAN-13 in the in-store range. Not checked for uniqueness — callers want
 * {@link generateUniqueBarcode}.
 *
 * `crypto.randomInt` rather than `randomBytes()[i] % 10`: 256 is not a multiple of 10, so the
 * modulo skews digits 0–5 higher than 6–9. Harmless at this scale, but the unbiased call is free.
 */
export function makeInternalEan13(): string {
  let base = INTERNAL_PREFIX;
  for (let i = 0; i < RANDOM_DIGITS; i++) base += String(crypto.randomInt(0, 10));
  return base + String(ean13CheckDigit(base));
}

/**
 * Mint a barcode no row in this organization already holds.
 *
 * PROBE-THEN-INSERT, never write-then-retry. Postgres aborts the WHOLE transaction on a
 * constraint violation, so catching a P2002 and trying again on the same `tx` fails with
 * "current transaction is aborted" — a retry may only wrap a whole transaction. A `SELECT` is
 * safe inside someone else's transaction; an aborted INSERT is not.
 *
 * `isTaken` MUST count soft-deleted rows. None of the barcode uniques are partial on
 * `deleted_at`, so a trashed row still owns its code — and handing out that code would fail
 * the insert and surface `resolveTrashedConflict`'s "it's in the trash, restore it" against a
 * value the operator never typed and cannot make sense of.
 *
 * Throws rather than returning a colliding value once the budget is spent: with 10^11
 * candidates, exhausting five draws means something is wrong with the probe, not with luck.
 */
export async function generateUniqueBarcode(
  isTaken: (candidate: string) => Promise<boolean>,
  attempts = 5,
): Promise<string> {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const candidate = makeInternalEan13();
    if (!(await isTaken(candidate))) return candidate;
  }
  throw new Error(`Could not generate an unused barcode after ${attempts} attempts`);
}
