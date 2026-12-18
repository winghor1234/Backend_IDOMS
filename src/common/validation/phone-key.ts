/**
 * The comparable form of a Lao phone number, so "020 5555 1234", "+856 20 5555 1234" and
 * "02055551234" are the same sign-in ID: digits only, without the 856 country code and the
 * leading trunk 0. Null when the text is not a phone number (letters, "@", fewer than 8 digits).
 */
export function phoneKey(raw: string | null | undefined): string | null {
  const text = raw?.trim() ?? '';
  if (!/^\+?[\d\s().-]+$/.test(text)) return null;
  const digits = text.replace(/\D/g, '').replace(/^856/, '').replace(/^0/, '');
  return digits.length >= 8 ? digits : null;
}
