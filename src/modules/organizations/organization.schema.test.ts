import { updateOrganizationSchema } from './organization.schema';

/**
 * `updateOrganizationSchema` IS the security boundary for self-service org edits — it is
 * the only thing standing between an owner's PATCH body and their org row, and it runs
 * before any service code. So the exclusions get as much coverage as the happy path.
 *
 * Pure and DB-free on purpose: these assertions must stay true no matter what the service
 * layer is refactored into.
 */

/** The narrowest body that satisfies the "send something" refine, for isolating one field. */
const withName = (extra: Record<string, unknown> = {}) => ({ name: 'Dok Champa', ...extra });

const parse = (body: Record<string, unknown>) => updateOrganizationSchema.safeParse(body);

describe('updateOrganizationSchema — what an owner may NOT write', () => {
  it('strips currency_code — prices are stored as minor units in the base currency', () => {
    const result = parse(withName({ currency_code: 'USD' }));
    expect(result.success).toBe(true);
    expect(result.success && result.data).not.toHaveProperty('currency_code');
  });

  it('strips slug, status, support_tier and logo_url', () => {
    const result = parse(
      withName({
        slug: 'hijacked',
        status: 'ACTIVE',
        support_tier: 'enterprise',
        logo_url: 'https://example.test/evil.png',
      }),
    );
    expect(result.success).toBe(true);
    const data = result.success ? result.data : {};
    for (const key of ['slug', 'status', 'support_tier', 'logo_url']) {
      expect(data).not.toHaveProperty(key);
    }
  });

  it('rejects a body of nothing but stripped keys', () => {
    // Would otherwise reach the service as an empty patch and 200 with no effect,
    // telling the caller their change landed when it never existed.
    expect(parse({ currency_code: 'USD', slug: 'hijacked' }).success).toBe(false);
  });

  it('rejects an empty body', () => {
    expect(parse({}).success).toBe(false);
  });
});

describe('updateOrganizationSchema — name', () => {
  it('accepts a name on its own', () => {
    const result = parse({ name: 'Dok Champa' });
    expect(result.success && result.data.name).toBe('Dok Champa');
  });

  it('rejects an empty or whitespace-only name', () => {
    for (const name of ['', '   ']) {
      const result = parse({ name });
      expect(result.success).toBe(false);
      expect(!result.success && result.error.issues[0]?.path).toEqual(['name']);
    }
  });

  it('rejects a name over 120 characters', () => {
    expect(parse({ name: 'a'.repeat(121) }).success).toBe(false);
  });

  it('trims before measuring length', () => {
    const result = parse({ name: `  ${'a'.repeat(120)}  ` });
    expect(result.success && result.data.name).toHaveLength(120);
  });

  it('has no null form — a name cannot be cleared', () => {
    expect(parse({ name: null }).success).toBe(false);
  });
});

describe('updateOrganizationSchema — clearable text', () => {
  const clearable = ['business_legal_name', 'vat_id', 'billing_email'] as const;

  it('maps "" to null so the column never holds an empty string', () => {
    for (const field of clearable) {
      const result = parse(withName({ [field]: '' }));
      expect(result.success && result.data[field]).toBeNull();
    }
  });

  it('accepts an explicit null', () => {
    for (const field of clearable) {
      const result = parse(withName({ [field]: null }));
      expect(result.success && result.data[field]).toBeNull();
    }
  });

  it('leaves an omitted field undefined, not null', () => {
    // The service only assigns defined keys, so this is what stops an untouched
    // column being nulled on every save.
    const result = parse({ name: 'Dok Champa' });
    expect(result.success && result.data.vat_id).toBeUndefined();
    expect(result.success && result.data.business_legal_name).toBeUndefined();
  });

  it('enforces the per-column max length', () => {
    expect(parse(withName({ business_legal_name: 'a'.repeat(201) })).success).toBe(false);
    expect(parse(withName({ vat_id: 'a'.repeat(81) })).success).toBe(false);
    expect(parse(withName({ business_legal_name: 'a'.repeat(200) })).success).toBe(true);
    expect(parse(withName({ vat_id: 'a'.repeat(80) })).success).toBe(true);
  });
});

describe('updateOrganizationSchema — brand_color', () => {
  it('accepts a 6-digit hex colour in either case', () => {
    expect(parse(withName({ brand_color: '#f54a00' })).success).toBe(true);
    expect(parse(withName({ brand_color: '#F54A00' })).success).toBe(true);
  });

  it('clears on null and on ""', () => {
    for (const value of [null, '']) {
      const result = parse(withName({ brand_color: value }));
      expect(result.success && result.data.brand_color).toBeNull();
    }
  });

  it('rejects a colour name, a 3-digit hex and a missing hash', () => {
    for (const value of ['red', '#fff', 'f54a00']) {
      expect(parse(withName({ brand_color: value })).success).toBe(false);
    }
  });
});

describe('updateOrganizationSchema — billing_email', () => {
  it('accepts a valid address', () => {
    const result = parse(withName({ billing_email: 'billing@dokchampa.la' }));
    expect(result.success && result.data.billing_email).toBe('billing@dokchampa.la');
  });

  it('rejects a malformed address', () => {
    expect(parse(withName({ billing_email: 'not-an-email' })).success).toBe(false);
  });

  it('clears on "" rather than failing validation', () => {
    // z.email() as the BASE type would reject "" before the clear-transform could run,
    // making the field impossible to empty from the form.
    const result = parse(withName({ billing_email: '' }));
    expect(result.success && result.data.billing_email).toBeNull();
  });
});

describe('updateOrganizationSchema — vat_rate_bps', () => {
  it('accepts the full range, 0% to 100%', () => {
    expect(parse(withName({ vat_rate_bps: 0 })).success).toBe(true);
    expect(parse(withName({ vat_rate_bps: 10_000 })).success).toBe(true);
  });

  it('rejects values outside it', () => {
    expect(parse(withName({ vat_rate_bps: -1 })).success).toBe(false);
    expect(parse(withName({ vat_rate_bps: 10_001 })).success).toBe(false);
  });

  it('rejects a fractional basis point', () => {
    expect(parse(withName({ vat_rate_bps: 12.5 })).success).toBe(false);
  });

  it('rejects a numeric string — no coercion', () => {
    // z.coerce.number() here would turn "abc" into NaN and store it.
    expect(parse(withName({ vat_rate_bps: '700' })).success).toBe(false);
  });
});

describe('updateOrganizationSchema — prices_include_vat', () => {
  it('accepts true and false', () => {
    expect(parse(withName({ prices_include_vat: true })).success).toBe(true);
    expect(parse(withName({ prices_include_vat: false })).success).toBe(true);
  });

  it('rejects a non-boolean', () => {
    expect(parse(withName({ prices_include_vat: 'true' })).success).toBe(false);
  });
});

describe('updateOrganizationSchema — timezone & locale', () => {
  it('accepts a real IANA zone', () => {
    expect(parse(withName({ timezone: 'Asia/Vientiane' })).success).toBe(true);
  });

  it('rejects a zone that does not exist', () => {
    // Every daily rollup is cut on this boundary; a typo would silently move a
    // day's numbers rather than fail.
    expect(parse(withName({ timezone: 'Mars/Olympus' })).success).toBe(false);
  });

  it('accepts BCP-47 locale tags', () => {
    for (const locale of ['lo-LA', 'en-US', 'zh-CN']) {
      expect(parse(withName({ locale })).success).toBe(true);
    }
  });

  it('rejects a locale longer than the VarChar(10) column', () => {
    expect(parse(withName({ locale: 'en-US-x-toolong' })).success).toBe(false);
  });
});
