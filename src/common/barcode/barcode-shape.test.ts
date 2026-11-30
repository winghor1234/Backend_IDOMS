import { barcodeShapeIssue } from './barcode-shape';

// The one place the shape rule is exercised directly. The staff-barcode guard and the users
// importer both call it, but they only assert that a bad value is refused — not which values are
// bad — so a change to the rule itself would otherwise pass every other test.
describe('barcodeShapeIssue', () => {
  it('has nothing to say about an absent barcode', () => {
    expect(barcodeShapeIssue(null)).toBeNull();
    expect(barcodeShapeIssue(undefined)).toBeNull();
  });

  it('accepts an EAN-13 whose check digit is right', () => {
    expect(barcodeShapeIssue('4006381333931')).toBeNull();
  });

  it('rejects an EAN-13 whose check digit is wrong', () => {
    expect(barcodeShapeIssue('4006381333932')).toMatch(/EAN-13.*check digit/);
  });

  it('accepts a UPC-A whose check digit is right', () => {
    expect(barcodeShapeIssue('036000291452')).toBeNull();
  });

  it('rejects a UPC-A whose check digit is wrong', () => {
    expect(barcodeShapeIssue('036000291453')).toMatch(/UPC-A.*check digit/);
  });

  it('accepts a short internal reference, which is a legitimate scan code', () => {
    expect(barcodeShapeIssue('EMP-0042')).toBeNull();
    expect(barcodeShapeIssue('12345')).toBeNull();
  });

  it('only checks the digits of a value that is exactly 12 or 13 digits long', () => {
    // 14 digits and 11 digits are not EAN-13 / UPC-A, so no check digit applies.
    expect(barcodeShapeIssue('40063813339319')).toBeNull();
    expect(barcodeShapeIssue('40063813339')).toBeNull();
  });

  it('rejects spaces and control characters, which no scanner emits', () => {
    expect(barcodeShapeIssue('EMP 0042')).toMatch(/spaces/);
    expect(barcodeShapeIssue('EMP-0042\n')).toMatch(/control characters/);
    expect(barcodeShapeIssue('EMP\t0042')).toMatch(/control characters/);
  });
});
