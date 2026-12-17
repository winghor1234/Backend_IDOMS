import {
  addressProblem,
  channelOfAddress,
  dateRange,
  fillTemplate,
  laoDateOf,
  laoInstant,
  nextRetryAt,
  offsetOf,
  recipientOf,
  smsParts,
  tabOf,
  templateChannels,
  windowOpenAt,
} from '@/modules/messaging/messaging.rules';
import { buildMessage } from '@/modules/messaging/message.factory';

const d = (s: string) => new Date(s);

describe('messaging rules', () => {
  it('fills the Lao variables and marks missing facts', () => {
    const text = 'ຮຽນ {ຜູ້ຕິດຕໍ່}: {ເລກພັນທະ} ຍອດ {ຍອດເງິນ} ຄົບ {ວັນຄົບກຳນົດ} ({ເຫຼືອ})';
    const v = { company: 'A', contact: 'B', ref: 'OB-1', amount: 1_500_000n, due: d('2026-12-20T00:00:00Z'), daysToDue: -3 };
    expect(fillTemplate(text, v)).toBe('ຮຽນ B: OB-1 ຍອດ 1,500,000 ₭ ຄົບ 20/12/2026 (ເກີນ 3 ມື້)');
    expect(fillTemplate('{ຜູ້ຕິດຕໍ່} {ເລກພັນທະ}', { company: 'A' })).toBe('A —');
  });

  it('counts Lao SMS parts: 70 in one, then 67 per part', () => {
    expect(smsParts('')).toBe(0);
    expect(smsParts('ກ'.repeat(70))).toBe(1);
    expect(smsParts('ກ'.repeat(71))).toBe(2);
    expect(smsParts('ກ'.repeat(135))).toBe(3);
  });

  it('checks addresses per channel', () => {
    expect(addressProblem('SMS', '')).toBe('NO_ADDRESS');
    expect(addressProblem('SMS', '020 77x1 0002')).toBe('BAD_ADDRESS');
    expect(addressProblem('SMS', '020 5551 2345')).toBeNull();
    expect(addressProblem('EMAIL', 'a@b.la')).toBeNull();
    expect(channelOfAddress('a@b.la')).toBe('EMAIL');
    expect(channelOfAddress('+856 20 5551 2345')).toBe('SMS');
    expect(channelOfAddress('nope')).toBeNull();
  });

  it('retries after 5 then 15 minutes, then gives up', () => {
    const now = d('2026-12-17T01:00:00Z');
    expect(nextRetryAt(1, now)?.toISOString()).toBe('2026-12-17T01:05:00.000Z');
    expect(nextRetryAt(2, now)?.toISOString()).toBe('2026-12-17T01:15:00.000Z');
    expect(nextRetryAt(3, now)).toBeNull();
  });

  it('works in Lao time (UTC+7)', () => {
    expect(laoInstant('2026-12-17', '08:00').toISOString()).toBe('2026-12-17T01:00:00.000Z');
    expect(laoDateOf(d('2026-12-16T18:00:00Z'))).toBe('2026-12-17');
    expect(dateRange('today', d('2026-12-17T05:00:00Z'))).toEqual({
      from: d('2026-12-16T17:00:00Z'),
      to: d('2026-12-17T17:00:00Z'),
    });
  });

  it('holds an SMS until the send window opens', () => {
    const early = d('2026-12-17T00:00:00Z'); // 07:00 Lao
    expect(windowOpenAt('08-17', early).toISOString()).toBe('2026-12-17T01:00:00.000Z');
    expect(windowOpenAt('07-19', early)).toBe(early);
    const late = d('2026-12-17T11:00:00Z'); // 18:00 Lao
    expect(windowOpenAt('08-17', late).toISOString()).toBe('2026-12-18T01:00:00.000Z');
    expect(windowOpenAt('ALL', late)).toBe(late);
  });

  it('maps statuses, template channels and rule offsets', () => {
    expect(tabOf('SENDING')).toBe('pending');
    expect(templateChannels('')).toEqual(['SMS']);
    expect(templateChannels('x')).toEqual(['SMS', 'EMAIL']);
    expect(offsetOf(3, 'AFTER')).toBe(-3);
  });

  it('writes to the primary contact, else the company', () => {
    const c = { name: 'A', phone: '020 1111 1111', email: null, contacts: [{ full_name: 'B', phone: null, email: 'b@a.la' }] };
    expect(recipientOf(c, 'EMAIL')).toEqual({ contact_name: 'B', address: 'b@a.la' });
    expect(recipientOf(c, 'SMS')).toEqual({ contact_name: 'B', address: '020 1111 1111' });
  });
});

describe('message factory', () => {
  const now = d('2026-12-17T01:00:00Z');
  const draft = {
    organization_id: 1n,
    category: 'OBLIGATION' as const,
    channel: 'SMS' as const,
    source: 'MANUAL' as const,
    company: { id: 5n, name: 'A', phone: '020 5551 2345', email: null, contacts: [] },
    subject: 'S {ເລກພັນທະ}',
    body: '{ຊື່ທຸລະກິດ} {ເລກພັນທະ}',
    facts: { ref: 'OB-1' },
    scheduled_at: null,
  };

  it('queues a message to send now, filled for its recipient (SMS has no subject)', () => {
    const m = buildMessage(draft, 'NTF-2612-0001', now);
    expect(m).toMatchObject({ status: 'QUEUED', body: 'A OB-1', subject: null, address: '020 5551 2345', next_attempt_at: now });
  });

  it('schedules a later one and fails one with no address at once', () => {
    const later = d('2026-12-18T01:00:00Z');
    expect(buildMessage({ ...draft, scheduled_at: later }, 'X', now)).toMatchObject({ status: 'SCHEDULED', scheduled_at: later });
    const m = buildMessage({ ...draft, channel: 'EMAIL' }, 'X', now);
    expect(m).toMatchObject({ status: 'FAILED', error_code: 'NO_ADDRESS', subject: 'S OB-1' });
  });
});
