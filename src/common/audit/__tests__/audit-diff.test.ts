import { describe, expect, it } from '@jest/globals';
import { diffRecords, isReversible } from '@/common/audit/audit-diff';
import { REDACTED, isSensitiveField, redactValue } from '@/common/audit/audit-redact';

describe('diffRecords', () => {
  it('reports only the fields that actually changed', () => {
    const changes = diffRecords({ rate: 600, name: 'Thai Baht' }, { rate: 620, name: 'Thai Baht' });
    expect(changes).toEqual([{ field: 'rate', from: 600, to: 620 }]);
  });

  it('treats a numeric string and a number as the same value', () => {
    // A PATCH body carries "620"; Prisma hands back 620. Without this, saving a form
    // untouched reports every numeric field as changed.
    expect(diffRecords({ rate: 620 }, { rate: '620' })).toEqual([]);
    expect(diffRecords({ rate: '620' }, { rate: 620 })).toEqual([]);
  });

  it('treats equal Dates as unchanged regardless of instance', () => {
    const a = new Date('2026-07-29T05:41:07.221Z');
    const b = new Date('2026-07-29T05:41:07.221Z');
    expect(diffRecords({ starts_at: a }, { starts_at: b })).toEqual([]);
  });

  it('ignores columns that change on every write', () => {
    const changes = diffRecords(
      { rate: 600, updated_at: new Date('2020-01-01') },
      { rate: 600, updated_at: new Date('2026-07-29') },
    );
    expect(changes).toEqual([]);
  });

  it('does not invent changes for fields a PATCH body omits', () => {
    // `after` is a partial patch. `name` is untouched, not set to null.
    const changes = diffRecords({ rate: 600, name: 'Thai Baht' }, { rate: 620 });
    expect(changes).toEqual([{ field: 'rate', from: 600, to: 620 }]);
  });

  it('reports a new field as a change from null', () => {
    expect(diffRecords({}, { rate: 620 })).toEqual([{ field: 'rate', from: null, to: 620 }]);
  });

  it('records that a secret changed without recording either value', () => {
    const changes = diffRecords({ password_hash: 'old-hash' }, { password_hash: 'new-hash' });
    expect(changes).toEqual([{ field: 'password_hash', from: REDACTED, to: REDACTED }]);
  });

  it('honours `only` so a whole-row `after` does not swamp a three-column patch', () => {
    const changes = diffRecords({ rate: 600, symbol: '฿' }, { rate: 620, symbol: 'B' }, { only: ['rate'] });
    expect(changes).toEqual([{ field: 'rate', from: 600, to: 620 }]);
  });

  it('returns nothing when `after` is missing', () => {
    expect(diffRecords({ rate: 600 }, null)).toEqual([]);
  });

  it('compares BigInt against its string form as equal', () => {
    expect(diffRecords({ branch_id: 3n }, { branch_id: '3' })).toEqual([]);
  });

  it('renders a Decimal change as plain numbers, and so as reversible', () => {
    const dec = (v: string) => ({ toFixed: (n: number) => Number(v).toFixed(n), toString: () => v });
    const changes = diffRecords({ rate_to_base: dec('600') }, { rate_to_base: dec('655') });
    expect(changes).toEqual([{ field: 'rate_to_base', from: 600, to: 655 }]);
    expect(isReversible(changes)).toBe(true);
  });

  it('treats an unchanged Decimal as unchanged', () => {
    const dec = (v: string) => ({ toFixed: (n: number) => Number(v).toFixed(n), toString: () => v });
    expect(diffRecords({ rate_to_base: dec('600') }, { rate_to_base: dec('600') })).toEqual([]);
  });
});

describe('isReversible', () => {
  it('accepts a scalar-only change', () => {
    expect(isReversible([{ field: 'rate', from: 600, to: 620 }])).toBe(true);
  });

  it('rejects an empty diff', () => {
    expect(isReversible([])).toBe(false);
  });

  it('rejects a redacted change — we cannot hand back a value we never stored', () => {
    expect(isReversible([{ field: 'pin_hash', from: REDACTED, to: REDACTED }])).toBe(false);
  });

  it('rejects the whole event if any field is non-scalar, rather than half-restoring', () => {
    expect(
      isReversible([
        { field: 'rate', from: 600, to: 620 },
        { field: 'branch_ids', from: [1, 2], to: [1] },
      ]),
    ).toBe(false);
  });
});

describe('isSensitiveField', () => {
  it.each(['password', 'password_hash', 'mfa_secret', 'refresh_token', 'pin', 'manager_pin', 'API_KEY'])(
    'redacts %s',
    (field) => expect(isSensitiveField(field)).toBe(true),
  );

  it.each(['pinned', 'shipping', 'spinner', 'description', 'rate', 'tokenizer_name'])(
    'leaves %s alone',
    (field) => expect(isSensitiveField(field)).toBe(false),
  );
});

describe('redactValue', () => {
  it('redacts nested secrets but keeps the surrounding shape', () => {
    expect(redactValue({ name: 'Somchai', auth: { password: 'hunter2', email: 'a@b.la' } })).toEqual({
      name: 'Somchai',
      auth: { password: REDACTED, email: 'a@b.la' },
    });
  });

  it('renders BigInt and Date the way the rest of the API does', () => {
    expect(redactValue({ id: 9n, at: new Date('2026-07-29T00:00:00.000Z') })).toEqual({
      id: '9',
      at: '2026-07-29T00:00:00.000Z',
    });
  });

  it('cuts cycles instead of throwing — an audit write must never fail a request', () => {
    const cyclic: Record<string, unknown> = { name: 'loop' };
    cyclic.self = cyclic;
    expect(() => redactValue(cyclic)).not.toThrow();
    expect(redactValue(cyclic)).toEqual({ name: 'loop', self: '[circular]' });
  });

  it('unwraps a Prisma Decimal instead of storing its internals', () => {
    // A Decimal is an object, so without special handling a rate change is recorded as
    // `{"d":[655],"e":2,"s":1}` — unreadable, and not a scalar, so the event would also
    // be judged non-reversible.
    const decimal = { toFixed: (n: number) => (655).toFixed(n), toString: () => '655' };
    expect(redactValue(decimal)).toBe(655);
    expect(redactValue({ rate_to_base: decimal })).toEqual({ rate_to_base: 655 });
  });

  it('keeps a Decimal as a string when a number would lose precision', () => {
    const big = { toFixed: () => '', toString: () => '9007199254740993.5500' };
    expect(redactValue(big)).toBe('9007199254740993.5500');
  });

  it('caps long arrays rather than storing them whole', () => {
    const out = redactValue(Array.from({ length: 60 }, (_, i) => i)) as unknown[];
    expect(out).toHaveLength(51);
    expect(out.at(-1)).toBe('[+10 more]');
  });
});
