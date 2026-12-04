import { EventEmitter } from 'node:events';
import type { NextFunction, Request, Response } from 'express';
import { type NotifyEvent, subscribeNotifyOrg } from '@/infra/realtime/event-bus';
import { broadcastWrites } from './data-changed';

const ORG = 7n;

function call(method: string, status: number, signedIn = true): NotifyEvent[] {
  const seen: NotifyEvent[] = [];
  const off = subscribeNotifyOrg(ORG, (e) => seen.push(e));
  const req = { method, authContext: signedIn ? { organization: { id: ORG } } : undefined } as unknown as Request;
  const res = Object.assign(new EventEmitter(), { statusCode: status }) as unknown as Response;
  let nextCalls = 0;
  const next: NextFunction = () => {
    nextCalls++;
  };

  broadcastWrites('obligations')(req, res, next);
  res.emit('finish');
  off();

  expect(nextCalls).toBe(1);
  return seen;
}

describe('broadcastWrites', () => {
  it('announces a successful write to the whole organization', () => {
    expect(call('POST', 200)).toEqual([{ type: 'data.changed', module: 'obligations' }]);
    expect(call('PATCH', 201)).toHaveLength(1);
    expect(call('DELETE', 204)).toHaveLength(1);
  });

  it('stays quiet for reads, failed writes and requests with no signed-in org', () => {
    expect(call('GET', 200)).toEqual([]);
    expect(call('POST', 400)).toEqual([]);
    expect(call('POST', 403)).toEqual([]);
    expect(call('POST', 200, false)).toEqual([]);
  });
});
