import { TrashedRecordConflictError } from '@/common/errors';
import { isUniqueViolation, resolveTrashedConflict, trashedConflict } from './trashed-conflict';

/**
 * The behaviour under test is a UX contract, not a mechanism: when a unique value is held by a
 * row the user cannot see, the error has to name that row. Everything else must fall through
 * untouched so each module keeps its own worded message.
 */

const P2002 = { code: 'P2002' };

describe('isUniqueViolation', () => {
  it('recognises a Prisma unique violation', () => {
    expect(isUniqueViolation(P2002)).toBe(true);
  });

  it('ignores every other error, including a look-alike with a different code', () => {
    expect(isUniqueViolation({ code: 'P2025' })).toBe(false);
    expect(isUniqueViolation(new Error('boom'))).toBe(false);
    expect(isUniqueViolation(null)).toBe(false);
    expect(isUniqueViolation(undefined)).toBe(false);
    expect(isUniqueViolation('P2002')).toBe(false);
  });
});

describe('trashedConflict', () => {
  it('carries the details the SPA needs to deep-link into Trash', () => {
    const err = trashedConflict({
      resource: 'customers',
      field: 'barcode',
      value: '8850001',
      noun: 'customer',
      holder: { id: 42n, name: 'Noy Sisouvanh' },
    });

    expect(err).toBeInstanceOf(TrashedRecordConflictError);
    expect(err.code).toBe('conflict_with_trashed');
    expect(err.statusCode).toBe(409);
    expect(err.details).toEqual({
      resource: 'customers',
      field: 'barcode',
      value: '8850001',
      trashed_id: '42',
      trashed_label: 'Noy Sisouvanh',
    });
  });

  it('falls back to the id when the trashed row has no usable name', () => {
    // A blank name is as useless as a missing one — "" in quotes reads as a bug, not a record.
    const err = trashedConflict({
      resource: 'branches',
      field: 'name',
      value: 'Main Branch',
      noun: 'branch',
      holder: { id: 9n, name: '   ' },
    });
    expect((err.details as { trashed_label: string }).trashed_label).toBe('#9');
  });

  it('reads the field name as prose, not as a column name', () => {
    const err = trashedConflict({
      resource: 'organizations',
      field: 'business_legal_name',
      value: 'Dok Champa Co., Ltd',
      noun: 'organization',
      holder: { id: 1n, name: 'Dok Champa' },
    });
    expect(err.message).toContain('business legal name');
    expect(err.message).not.toContain('business_legal_name');
  });
});

describe('resolveTrashedConflict', () => {
  const base = {
    resource: 'customers',
    field: 'email',
    noun: 'customer',
  };

  it('names the trashed row that is holding the value', async () => {
    const err = await resolveTrashedConflict(P2002, {
      ...base,
      value: 'noi@example.la',
      find: async () => ({ id: 7n, name: 'Noi' }),
    });
    expect(err).toBeInstanceOf(TrashedRecordConflictError);
    expect(err?.message).toContain('Noi');
  });

  it('returns null when a LIVE row holds the value, so the caller keeps its own message', async () => {
    const err = await resolveTrashedConflict(P2002, {
      ...base,
      value: 'noi@example.la',
      find: async () => null,
    });
    expect(err).toBeNull();
  });

  it('never queries on a non-unique error', async () => {
    let queried = false;
    const err = await resolveTrashedConflict(new Error('connection lost'), {
      ...base,
      value: 'noi@example.la',
      find: async () => {
        queried = true;
        return { id: 7n, name: 'Noi' };
      },
    });
    expect(err).toBeNull();
    expect(queried).toBe(false);
  });

  it('never queries when there is no value to look up', async () => {
    // A PATCH that did not touch the unique field can still hit P2002 via another column;
    // probing with an empty string would match every row whose value is blank.
    let queried = false;
    const find = async () => {
      queried = true;
      return { id: 7n, name: 'Noi' };
    };
    expect(await resolveTrashedConflict(P2002, { ...base, value: undefined, find })).toBeNull();
    expect(await resolveTrashedConflict(P2002, { ...base, value: null, find })).toBeNull();
    expect(await resolveTrashedConflict(P2002, { ...base, value: '  ', find })).toBeNull();
    expect(queried).toBe(false);
  });

  it('looks up the TRIMMED value, matching what the write would have stored', async () => {
    let seen = '';
    await resolveTrashedConflict(P2002, {
      ...base,
      value: '  noi@example.la  ',
      find: async (v) => {
        seen = v;
        return null;
      },
    });
    expect(seen).toBe('noi@example.la');
  });
});
