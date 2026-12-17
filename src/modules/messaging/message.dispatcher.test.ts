import type { OutboundMessage } from '@/generated/prisma/client';
import { SendError } from '@/modules/messaging/channel.service';
import { MessageDispatcher } from '@/modules/messaging/message.dispatcher';
import type { MessageRepository } from '@/modules/messaging/message.repository';

const NOW = new Date('2026-12-17T03:00:00Z'); // 10:00 Lao, inside the SMS window
const settings = {
  sms: { enabled: true, sender_id: 'OTS-GOV', daily_limit: 10, window: '08-17' as const },
  email: { enabled: true, from_name: 'x' },
};

function setup(msg: Partial<OutboundMessage>, deliver: () => Promise<void>, smsSent = 0) {
  const row = { id: 1n, organization_id: 1n, channel: 'SMS', attempts: 0, retry_base: 0, ...msg } as OutboundMessage;
  const moves: unknown[] = [];
  const repo = {
    promoteScheduled: async () => ({ count: 0 }),
    requeueStuck: async () => ({ count: 0 }),
    dueIds: async () => [{ id: 1n }],
    moveIf: async (_id: bigint, from: string[], data: unknown) => {
      moves.push({ from, data });
      return true;
    },
    findById: async () => row,
    addAttempt: async () => ({}),
    smsSentSince: async () => smsSent,
  } as unknown as MessageRepository;
  const d = new MessageDispatcher(repo, { settings: async () => settings, deliver });
  return { d, moves };
}

describe('message dispatcher', () => {
  it('marks a delivered message SENT', async () => {
    const { d, moves } = setup({}, async () => {});
    expect(await d.run(NOW)).toMatchObject({ sent: 1 });
    expect(moves.at(-1)).toMatchObject({ from: ['SENDING'], data: { status: 'SENT', attempts: 1 } });
  });

  it('retries a passing error, and fails a permanent one at once', async () => {
    const flaky = setup({}, async () => Promise.reject(new SendError('SEND_ERROR', 'timeout')));
    expect(await flaky.d.run(NOW)).toMatchObject({ retrying: 1 });
    expect(flaky.moves.at(-1)).toMatchObject({ data: { status: 'QUEUED', error_code: 'SEND_ERROR' } });

    const broken = setup({}, async () => Promise.reject(new SendError('NO_PROVIDER', 'none')));
    expect(await broken.d.run(NOW)).toMatchObject({ failed: 1 });
    expect(broken.moves.at(-1)).toMatchObject({ data: { status: 'FAILED', next_attempt_at: null } });
  });

  it('gives up after the third try since the last manual retry', async () => {
    const { d, moves } = setup({ attempts: 4, retry_base: 2 }, async () => Promise.reject(new Error('x')));
    expect(await d.run(NOW)).toMatchObject({ failed: 1 });
    expect(moves.at(-1)).toMatchObject({ data: { status: 'FAILED', attempts: 5 } });
  });

  it('holds SMS over the daily limit until the next window', async () => {
    const { d, moves } = setup({}, async () => {}, 10);
    expect(await d.run(NOW)).toMatchObject({ deferred: 1 });
    expect(moves.at(-1)).toMatchObject({ data: { status: 'QUEUED', next_attempt_at: new Date('2026-12-18T01:00:00Z') } });
  });
});
