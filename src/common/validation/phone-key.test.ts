import { describe, expect, it } from '@jest/globals';
import { phoneKey } from './phone-key';

describe('phoneKey', () => {
  it('reads every common way of writing the same Lao number', () => {
    expect(phoneKey('020 5555 1234')).toBe('2055551234');
    expect(phoneKey('+856 20 5555 1234')).toBe('2055551234');
    expect(phoneKey('856-20-5555-1234')).toBe('2055551234');
    expect(phoneKey('(020) 5555.1234')).toBe('2055551234');
  });

  it('refuses anything that is not a phone number', () => {
    expect(phoneKey('owner@demo.test')).toBeNull();
    expect(phoneKey('noy.dk')).toBeNull();
    expect(phoneKey('1234567')).toBeNull();
    expect(phoneKey('')).toBeNull();
    expect(phoneKey(null)).toBeNull();
  });
});
