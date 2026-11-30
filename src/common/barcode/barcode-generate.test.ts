import { jest } from '@jest/globals';
import { barcodeShapeIssue } from './barcode-shape';
import {
  ean13CheckDigit,
  generateUniqueBarcode,
  makeInternalEan13,
} from './barcode-generate';

describe('makeInternalEan13', () => {
  it('emits 13 digits in the GS1 restricted-circulation range', () => {
    for (let i = 0; i < 200; i++) {
      const code = makeInternalEan13();
      expect(code).toMatch(/^2\d{12}$/);
    }
  });

  it('emits a value the shape check accepts', () => {
    // `barcode-shape.ts` carries its own copy of the check-digit maths. If the two ever drift,
    // every generated barcode would be rejected by the guard that is supposed to wave it through.
    for (let i = 0; i < 200; i++) {
      expect(barcodeShapeIssue(makeInternalEan13())).toBeNull();
    }
  });

  it('appends a check digit computed over the first twelve digits only', () => {
    const code = makeInternalEan13();
    expect(Number(code[12])).toBe(ean13CheckDigit(code.slice(0, 12)));
  });

  it('does not repeat itself', () => {
    const seen = new Set(Array.from({ length: 500 }, () => makeInternalEan13()));
    expect(seen.size).toBe(500);
  });
});

/** The probe's exact shape, so `jest.fn` infers a `Promise<boolean>` rather than `unknown`. */
type Probe = (candidate: string) => Promise<boolean>;

describe('generateUniqueBarcode', () => {
  it('returns the first candidate nothing holds', async () => {
    const isTaken = jest.fn<Probe>().mockResolvedValue(false);
    const code = await generateUniqueBarcode(isTaken);
    expect(code).toMatch(/^2\d{12}$/);
    expect(isTaken).toHaveBeenCalledTimes(1);
    expect(isTaken).toHaveBeenCalledWith(code);
  });

  it('draws again past a taken candidate', async () => {
    const isTaken = jest
      .fn<Probe>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(true)
      .mockResolvedValue(false);
    const code = await generateUniqueBarcode(isTaken);
    expect(isTaken).toHaveBeenCalledTimes(3);
    // The winner is the third draw, not one of the two rejected ones.
    expect(isTaken.mock.calls[2]![0]).toBe(code);
  });

  it('throws rather than handing back a colliding code', async () => {
    const isTaken = jest.fn<Probe>().mockResolvedValue(true);
    await expect(generateUniqueBarcode(isTaken, 3)).rejects.toThrow(
      'Could not generate an unused barcode after 3 attempts',
    );
    expect(isTaken).toHaveBeenCalledTimes(3);
  });
});
