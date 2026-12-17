import { newVerifyCode, normalizeKey, VERIFY_CODE_RE } from './certificate.rules';

describe('verify code', () => {
  it('is OTS-XXXX-XXXX without look-alike characters', () => {
    const code = newVerifyCode();
    expect(code).toMatch(VERIFY_CODE_RE);
    expect(code.slice(4)).not.toMatch(/[01OIL]/);
    expect(newVerifyCode(() => 0)).toBe('OTS-AAAA-AAAA');
  });

  it('forgives case and spaces in a typed code, leaves a token alone', () => {
    expect(normalizeKey(' ots-7k4q-92xm ')).toBe('OTS-7K4Q-92XM');
    expect(normalizeKey('aB_cd-efghijklmnop')).toBe('aB_cd-efghijklmnop');
  });
});
