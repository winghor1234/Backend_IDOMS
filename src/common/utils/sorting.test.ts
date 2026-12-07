import { z } from 'zod';
import { orderByOf, sortQuery } from './sorting';

const schema = z.object(sortQuery(['name', 'created_at'], 'created_at'));

describe('sortQuery', () => {
  it('defaults to the given field, newest first', () => {
    expect(schema.parse({})).toEqual({ sort: 'created_at', order: 'desc' });
  });

  it('accepts a listed field and direction', () => {
    expect(schema.parse({ sort: 'name', order: 'asc' })).toEqual({ sort: 'name', order: 'asc' });
  });

  it('rejects a field that is not listed (no sorting by arbitrary columns)', () => {
    expect(() => schema.parse({ sort: 'password' })).toThrow();
    expect(() => schema.parse({ order: 'up' })).toThrow();
  });
});

describe('orderByOf', () => {
  const columns: Record<'name' | 'created_at', (o: 'asc' | 'desc') => object> = {
    name: (o: 'asc' | 'desc') => ({ company: { name: o } }),
    created_at: (o: 'asc' | 'desc') => ({ created_at: o }),
  };

  it('maps the field, then breaks ties by id in the same direction', () => {
    expect(orderByOf(columns, 'name', 'asc')).toEqual([{ company: { name: 'asc' } }, { id: 'asc' }]);
    expect(orderByOf(columns, 'created_at', 'desc')).toEqual([{ created_at: 'desc' }, { id: 'desc' }]);
  });
});
