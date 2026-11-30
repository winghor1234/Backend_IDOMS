import { MAIL_LOCALES, interpolate, normalizeLocale, stringsFor } from '@/infra/mail/i18n';

/**
 * Key parity is enforced by the compiler — every catalogue is typed `MailStrings`, so a
 * missing key never reaches here. What the compiler CANNOT catch is a translator who
 * copies the English file and leaves values untranslated, or who drops a `{{token}}`
 * while rewording. Both ship a broken email that typechecks perfectly.
 */

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'string') out[key] = v;
    else if (v && typeof v === 'object')
      Object.assign(out, flatten(v as Record<string, unknown>, key));
  }
  return out;
}

const en = flatten(stringsFor('en'));

describe('mail i18n catalogues', () => {
  it('ships all seven product locales', () => {
    expect([...MAIL_LOCALES]).toEqual(['en', 'lo', 'th', 'zh', 'vi', 'ja', 'ko']);
  });

  it.each(MAIL_LOCALES.filter((l) => l !== 'en'))(
    '%s has the same keys as en and leaves no placeholder behind',
    (locale) => {
      const target = flatten(stringsFor(locale));
      expect(Object.keys(target).sort()).toEqual(Object.keys(en).sort());

      for (const [key, value] of Object.entries(en)) {
        // Every {{token}} the English uses must survive the translation, or the reader
        // gets a literal "{{org}}" — or worse, a sentence missing its subject.
        const tokens = (value.match(/\{\{\w+\}\}/g) ?? []).sort();
        const translatedTokens = ((target[key] ?? '').match(/\{\{\w+\}\}/g) ?? []).sort();
        expect(translatedTokens).toEqual(tokens);
      }
    },
  );

  it.each(MAIL_LOCALES.filter((l) => l !== 'en'))('%s is actually translated', (locale) => {
    const target = flatten(stringsFor(locale));
    // A handful of shared proper nouns legitimately match ("NAFRI"), so compare the
    // body of the catalogue rather than demanding every single string differ.
    const identical = Object.keys(en).filter((k) => en[k] === target[k]);
    expect(identical).toEqual([]);
  });
});

describe('normalizeLocale', () => {
  it('narrows a BCP-47 tag to the base language', () => {
    expect(normalizeLocale('en-US')).toBe('en');
    expect(normalizeLocale('lo-LA')).toBe('lo');
    expect(normalizeLocale('zh-Hans-CN')).toBe('zh');
    expect(normalizeLocale('TH')).toBe('th');
  });

  it('returns null for anything unshipped, so the caller falls back deliberately', () => {
    expect(normalizeLocale('fr-FR')).toBeNull();
    expect(normalizeLocale('')).toBeNull();
    expect(normalizeLocale(null)).toBeNull();
    expect(normalizeLocale(undefined)).toBeNull();
  });
});

describe('interpolate', () => {
  it('fills known tokens and leaves unknown ones visible', () => {
    expect(interpolate('Join {{org}}', { org: 'Dok Champa' })).toBe('Join Dok Champa');
    // Leaving it literal makes the bug obvious in a test inbox instead of producing
    // "Join " and reading like a copy decision.
    expect(interpolate('Join {{org}}', {})).toBe('Join {{org}}');
  });
});
