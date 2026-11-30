import {
  contractPayloadTypes,
  redactPayload,
  redactionCoverage,
  VISIBLE_FIELDS_FOR_TEST,
} from '@/modules/notify-history/notify-history.redact';
import type { NotifyPayload } from '@/infra/notify/contract/notify.contract';

describe('notify-history redaction', () => {
  /**
   * The guard that matters. Every other test here checks today's payloads; this one fails
   * the day someone adds a member to the contract's union and does not decide what of it
   * may be shown — which is the only realistic way a new secret starts leaking.
   */
  it('has an allowlist entry for every payload type the contract defines', () => {
    const { uncovered } = redactionCoverage();
    expect(uncovered).toEqual([]);
    expect(contractPayloadTypes().length).toBeGreaterThan(0);
  });

  it('never lists a URL-bearing field in any allowlist', () => {
    for (const [type, fields] of Object.entries(VISIBLE_FIELDS_FOR_TEST)) {
      const urlFields = fields.filter((field) => /url$/i.test(field));
      expect({ type, urlFields }).toEqual({ type, urlFields: [] });
    }
  });

  it('withholds the reset URL and says that it did', () => {
    const payload = {
      type: 'password-reset',
      to: 'owner@demo.test',
      resetUrl: 'https://app.example.org/reset?token=live-secret',
      expiresAt: '2026-09-07T00:00:00.000Z',
    } as NotifyPayload;

    const { fields, omitted } = redactPayload(payload);

    expect(fields).toEqual({ to: 'owner@demo.test', expiresAt: '2026-09-07T00:00:00.000Z' });
    expect(omitted).toEqual(['resetUrl']);
    expect(JSON.stringify(fields)).not.toContain('live-secret');
  });

  it('withholds the invite URL but keeps what support needs to identify the invite', () => {
    const payload = {
      type: 'invite',
      to: 'new@demo.test',
      inviteUrl: 'https://app.example.org/invite?token=live-secret',
      organizationName: 'Dok Champa',
      invitedByName: 'Somchai',
      expiresAt: '2026-09-07T00:00:00.000Z',
      isOwner: false,
    } as NotifyPayload;

    const { fields, omitted } = redactPayload(payload);

    expect(omitted).toEqual(['inviteUrl']);
    expect(fields.organizationName).toBe('Dok Champa');
    expect(JSON.stringify(fields)).not.toContain('live-secret');
  });

  it('strips the storage key from invoice attachments but keeps the filename', () => {
    const payload = {
      type: 'invoice',
      to: ['billing@demo.test'],
      invoiceUrl: 'https://app.example.org/invoices/1?sig=live-secret',
      reference: 'INV-2026-0001',
      issuerName: 'NAFRI',
      billedTo: 'Dok Champa',
      amountDue: '₭53,500',
      dueDate: '2026-09-30',
      period: 'September 2026',
      isPaid: false,
      attachments: [
        { filename: 'INV-2026-0001.pdf', contentType: 'application/pdf', storageKey: 'r2/live-key' },
      ],
      invoiceId: '42',
    } as NotifyPayload;

    const { fields, omitted } = redactPayload(payload);

    expect(omitted).toEqual(['invoiceUrl']);
    expect(fields.attachments).toEqual([
      { filename: 'INV-2026-0001.pdf', contentType: 'application/pdf' },
    ]);
    expect(JSON.stringify(fields)).not.toContain('live-key');
    expect(JSON.stringify(fields)).not.toContain('live-secret');
  });

  it('shows the whole body for generic email and WhatsApp text, which carry no credential', () => {
    const generic = redactPayload({
      type: 'generic',
      to: 'someone@demo.test',
      subject: 'Your table is ready',
      html: '<p>Ready</p>',
      text: 'Ready',
    } as NotifyPayload);
    expect(generic.omitted).toEqual([]);
    expect(generic.fields.html).toBe('<p>Ready</p>');

    const whatsapp = redactPayload({
      type: 'text',
      to: '+8562012345678',
      text: 'Your order is ready',
    } as NotifyPayload);
    expect(whatsapp.omitted).toEqual([]);
    expect(whatsapp.fields.text).toBe('Your order is ready');
  });

  it('emits nothing at all for a type it does not recognise', () => {
    const { fields, omitted } = redactPayload({
      type: 'not-a-real-template',
      to: 'someone@demo.test',
      secretUrl: 'https://example.test/live-secret',
    } as unknown as NotifyPayload);

    expect(fields).toEqual({});
    expect(omitted.sort()).toEqual(['secretUrl', 'to']);
  });
});
