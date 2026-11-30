import {
  buildNotifyHistoryOrderBy,
  buildNotifyHistoryWhere,
} from '@/modules/notify-history/notify-history.repository';
import { listNotifyHistoryQuery } from '@/modules/notify-history/notify-history.schema';

describe('buildNotifyHistoryWhere', () => {
  it('is empty when nothing is filtered — the default view is every message', () => {
    expect(buildNotifyHistoryWhere({})).toEqual({});
  });

  it('turns repeated status and channel params into IN clauses', () => {
    expect(buildNotifyHistoryWhere({ status: ['PENDING', 'PUBLISHED'], channel: ['EMAIL'] })).toEqual({
      status: { in: ['PENDING', 'PUBLISHED'] },
      channel: { in: ['EMAIL'] },
    });
  });

  it('ignores empty arrays rather than emitting `in: []`, which matches nothing', () => {
    expect(buildNotifyHistoryWhere({ status: [], channel: [] })).toEqual({});
  });

  it('matches a recipient case-insensitively on a substring', () => {
    expect(buildNotifyHistoryWhere({ recipient: 'Owner@Demo' })).toEqual({
      recipient: { contains: 'Owner@Demo', mode: 'insensitive' },
    });
  });

  it('spans recipient and subject for free text, and deliberately not `type`', () => {
    const where = buildNotifyHistoryWhere({ q: 'invite' });
    expect(where.OR).toEqual([
      { recipient: { contains: 'invite', mode: 'insensitive' } },
      { subject: { contains: 'invite', mode: 'insensitive' } },
    ]);
    expect(where).not.toHaveProperty('type');
  });

  it('builds a half-open range from either bound alone', () => {
    const from = new Date('2026-09-01T00:00:00.000Z');
    const to = new Date('2026-09-30T00:00:00.000Z');
    expect(buildNotifyHistoryWhere({ date_from: from })).toEqual({ created_at: { gte: from } });
    expect(buildNotifyHistoryWhere({ date_to: to })).toEqual({ created_at: { lte: to } });
    expect(buildNotifyHistoryWhere({ date_from: from, date_to: to })).toEqual({
      created_at: { gte: from, lte: to },
    });
  });

  it('combines every filter without dropping one', () => {
    const where = buildNotifyHistoryWhere({
      status: ['FAILED'],
      channel: ['EMAIL'],
      type: 'invite',
      organization_id: 7n,
      user_id: 9n,
      message_id: '11111111-2222-3333-4444-555555555555',
      request_id: 'req-1',
      recipient: 'owner@demo.test',
      date_from: new Date('2026-09-01T00:00:00.000Z'),
    });
    expect(Object.keys(where).sort()).toEqual([
      'channel',
      'created_at',
      'message_id',
      'organization_id',
      'recipient',
      'request_id',
      'status',
      'type',
      'user_id',
    ]);
  });
});

describe('buildNotifyHistoryOrderBy', () => {
  it('reads a leading dash as descending', () => {
    expect(buildNotifyHistoryOrderBy('-created_at')).toEqual({ created_at: 'desc' });
    expect(buildNotifyHistoryOrderBy('created_at')).toEqual({ created_at: 'asc' });
    expect(buildNotifyHistoryOrderBy('-attempts')).toEqual({ attempts: 'desc' });
  });
});

describe('listNotifyHistoryQuery', () => {
  it('defaults to newest first with the shared paging defaults', () => {
    const parsed = listNotifyHistoryQuery.parse({});
    expect(parsed).toMatchObject({ sort: '-created_at', limit: 20, offset: 0 });
  });

  /**
   * The shape that actually reaches this schema over HTTP. `hppMiddleware` collapses a
   * repeated query key to its last value app-wide, so `?status=A&status=B` would silently
   * filter on B alone — comma-separated is the only multi-select that survives the guard.
   */
  it('parses a comma-separated multi-select, and a single value, and an array', () => {
    expect(listNotifyHistoryQuery.parse({ status: 'FAILED' }).status).toEqual(['FAILED']);
    expect(listNotifyHistoryQuery.parse({ status: 'FAILED,SENT' }).status).toEqual([
      'FAILED',
      'SENT',
    ]);
    expect(listNotifyHistoryQuery.parse({ status: ' FAILED , SENT ' }).status).toEqual([
      'FAILED',
      'SENT',
    ]);
    expect(listNotifyHistoryQuery.parse({ status: ['FAILED', 'SENT'] }).status).toEqual([
      'FAILED',
      'SENT',
    ]);
    expect(listNotifyHistoryQuery.parse({ channel: 'EMAIL,WHATSAPP' }).channel).toEqual([
      'EMAIL',
      'WHATSAPP',
    ]);
  });

  it('treats an empty multi-select as no filter rather than as `in: []`', () => {
    expect(listNotifyHistoryQuery.parse({ status: '' }).status).toBeUndefined();
    expect(listNotifyHistoryQuery.parse({ status: ' , ' }).status).toBeUndefined();
  });

  it('rejects an unknown member of a multi-select instead of dropping it silently', () => {
    const result = listNotifyHistoryQuery.safeParse({ status: 'FAILED,NOPE' });
    expect(result.success).toBe(false);
  });

  it('rejects an unknown sort field rather than silently ignoring it', () => {
    expect(listNotifyHistoryQuery.safeParse({ sort: 'recipient' }).success).toBe(false);
  });

  it('rejects a message_id that is not a uuid', () => {
    expect(listNotifyHistoryQuery.safeParse({ message_id: 'nope' }).success).toBe(false);
  });

  it('requires two characters of free text, so it cannot scan the table', () => {
    expect(listNotifyHistoryQuery.safeParse({ q: 'a' }).success).toBe(false);
    expect(listNotifyHistoryQuery.safeParse({ q: 'ab' }).success).toBe(true);
  });
});
