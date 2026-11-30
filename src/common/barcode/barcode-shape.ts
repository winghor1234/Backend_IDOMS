/**
 * Is this string a plausible scan code? — the pure half of `users.barcode-guard.ts`.
 *
 * That guard is Express middleware: it reaches for a repository to read the record's current
 * barcode, so importing it drags Prisma in. A `<module>.import.ts` is deliberately pure — its
 * whole point is that a DB-free jest test can import it — so the check lives here instead, and
 * the guard and the importer share this one copy.
 *
 * Deliberately narrow. It only fires on things no scanner ever emits, and on the two fixed-width
 * symbologies whose own check digit proves the value was mistyped. "Not a standard barcode" is a
 * legitimate state — plenty of organizations use short internal references and those must keep
 * working.
 */

/** Control characters and whitespace — no scanner emits either, so both are operator error. */
const CONTROL_CHARS = /[\x00-\x1F\x7F]/;

/** Over the first TWELVE digits — the 13th IS the check digit and must not feed its own sum. */
function ean13CheckDigit(d12: string): number {
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    const n = Number(d12[i]);
    sum += i % 2 === 0 ? n : n * 3;
  }
  return (10 - (sum % 10)) % 10;
}

function upcaCheckDigit(d11: string): number {
  let oddSum = 0;
  let evenSum = 0;
  for (let i = 0; i < 11; i++) {
    const n = Number(d11[i]);
    if (i % 2 === 0) oddSum += n;
    else evenSum += n;
  }
  return (10 - ((oddSum * 3 + evenSum) % 10)) % 10;
}

/** The reason this value cannot be a scan code, or null when it is acceptable. */
export function barcodeShapeIssue(barcode: string | null | undefined): string | null {
  if (barcode === null || barcode === undefined) return null;
  if (CONTROL_CHARS.test(barcode)) return 'A barcode cannot contain control characters.';
  if (/\s/.test(barcode)) return 'A barcode cannot contain spaces.';
  if (/^\d{13}$/.test(barcode) && Number(barcode[12]) !== ean13CheckDigit(barcode.slice(0, 12))) {
    return 'This looks like an EAN-13 barcode but its check digit is wrong.';
  }
  if (/^\d{12}$/.test(barcode) && Number(barcode[11]) !== upcaCheckDigit(barcode.slice(0, 11))) {
    return 'This looks like a UPC-A barcode but its check digit is wrong.';
  }
  return null;
}
