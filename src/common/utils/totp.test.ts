import {
  base32Decode,
  base32Encode,
  buildOtpauthUri,
  generateTotp,
  generateTotpSecret,
  verifyTotp,
} from '@/common/utils/totp';

// RFC 6238 Appendix B reference secret (ASCII "12345678901234567890"), SHA1 variant.
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    const bytes = Buffer.from([0, 1, 2, 250, 128, 255, 42, 7]);
    expect(base32Decode(base32Encode(bytes))).toEqual(bytes);
  });

  it('encodes the RFC secret to the well-known value', () => {
    expect(RFC_SECRET).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('is tolerant of lowercase and spaces on decode', () => {
    expect(base32Decode('gezd gnbv')).toEqual(base32Decode('GEZDGNBV'));
  });
});

describe('generateTotp — RFC 6238 vectors (6-digit truncation of the 8-digit vectors)', () => {
  // The RFC lists 8-digit codes; the trailing 6 digits are the standard 6-digit TOTP.
  const cases: Array<[number, string]> = [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
  ];
  it.each(cases)('t=%is → %s', (seconds, expected) => {
    expect(generateTotp(RFC_SECRET, { timestamp: seconds * 1000 })).toBe(expected);
  });
});

describe('verifyTotp', () => {
  it('accepts the code for the current period', () => {
    const now = Date.now();
    const code = generateTotp(RFC_SECRET, { timestamp: now });
    expect(verifyTotp(RFC_SECRET, code, { timestamp: now })).toBe(true);
  });

  it('accepts a code from the previous period within the ±1 window', () => {
    const now = 1_000_000_000_000;
    const prev = generateTotp(RFC_SECRET, { timestamp: now - 30_000 });
    expect(verifyTotp(RFC_SECRET, prev, { timestamp: now, window: 1 })).toBe(true);
    expect(verifyTotp(RFC_SECRET, prev, { timestamp: now, window: 0 })).toBe(false);
  });

  it('rejects a wrong code, wrong length, and non-numeric input', () => {
    const now = Date.now();
    expect(verifyTotp(RFC_SECRET, '000000', { timestamp: 59_000 })).toBe(false);
    expect(verifyTotp(RFC_SECRET, '12345', { timestamp: now })).toBe(false);
    expect(verifyTotp(RFC_SECRET, 'abcdef', { timestamp: now })).toBe(false);
  });

  it('tolerates spaces in the submitted code', () => {
    expect(verifyTotp(RFC_SECRET, '287 082', { timestamp: 59_000 })).toBe(true);
  });
});

describe('generateTotpSecret', () => {
  it('produces distinct, decodable secrets', () => {
    const a = generateTotpSecret();
    const b = generateTotpSecret();
    expect(a).not.toBe(b);
    expect(base32Decode(a).length).toBe(20);
  });
});

describe('buildOtpauthUri', () => {
  it('encodes issuer, account and params', () => {
    const uri = buildOtpauthUri({ secret: RFC_SECRET, accountName: 'ada@demo.test', issuer: 'NAFRI Admin' });
    expect(uri).toContain('otpauth://totp/');
    expect(uri).toContain(`secret=${RFC_SECRET}`);
    expect(uri).toContain('issuer=NAFRI+Admin');
    expect(uri).toContain('digits=6');
    expect(uri).toContain('period=30');
  });
});
