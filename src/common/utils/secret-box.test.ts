import { openSecret, sealSecret } from '@/common/utils/secret-box';

describe('secret-box', () => {
  it('round-trips a secret', () => {
    const plaintext = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(openSecret(sealSecret(plaintext))).toBe(plaintext);
  });

  it('produces different ciphertext each time (random IV)', () => {
    expect(sealSecret('same')).not.toBe(sealSecret('same'));
  });

  it('fails closed on a tampered ciphertext', () => {
    const sealed = sealSecret('secret');
    const parts = sealed.split('.');
    // Flip the last base64url char of the ciphertext segment.
    const ct = parts[3];
    if (!ct) throw new Error('unexpected seal format');
    parts[3] = ct.slice(0, -1) + (ct.slice(-1) === 'A' ? 'B' : 'A');
    expect(() => openSecret(parts.join('.'))).toThrow();
  });

  it('rejects a malformed envelope', () => {
    expect(() => openSecret('not-a-sealed-secret')).toThrow('Malformed sealed secret');
  });
});
