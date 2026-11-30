import { jest } from '@jest/globals';
import type { SESv2Client } from '@aws-sdk/client-sesv2';
import { SesMailProvider } from '@/infra/mail/providers/ses.provider';

/**
 * The two things this provider must never get wrong.
 *
 * 1. It sends RAW MIME, not `Content.Simple`. Simple send silently cannot carry
 *    attachments — SES accepts the call and drops them — so a report emailed through
 *    the simple path would arrive with the body and no PDF.
 * 2. It does NOT pass explicit credentials unless the SES-specific keys are set.
 *    `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` in this backend hold CLOUDFLARE R2
 *    keys; picking those up would 403 every send in a way that reads like an IAM policy
 *    problem. Absent SES keys must mean "use the default AWS chain".
 */

type Captured = { input: Record<string, unknown> };

function fakeClient(captured: Captured[], messageId = 'ses-msg-1'): SESv2Client {
  return {
    send: jest.fn(async (cmd: { input: Record<string, unknown> }) => {
      captured.push({ input: cmd.input });
      return { MessageId: messageId };
    }),
  } as unknown as SESv2Client;
}

const baseMessage = {
  to: 'owner@demo.test',
  subject: 'Reset your password',
  html: '<p>hello</p>',
  text: 'hello',
};

describe('SesMailProvider', () => {
  it('sends raw MIME, never Content.Simple', async () => {
    const captured: Captured[] = [];
    const provider = new SesMailProvider(fakeClient(captured));

    const result = await provider.send(baseMessage);

    expect(captured).toHaveLength(1);
    const input = captured[0]!.input as {
      Content?: { Raw?: { Data?: Buffer }; Simple?: unknown };
      Destination?: { ToAddresses?: string[] };
    };
    expect(input.Content?.Simple).toBeUndefined();
    expect(input.Content?.Raw?.Data).toBeInstanceOf(Buffer);
    expect(input.Destination?.ToAddresses).toEqual(['owner@demo.test']);
    expect(result).toEqual({ provider: 'ses', providerMessageId: 'ses-msg-1' });
  });

  it('carries an attachment through into the MIME body', async () => {
    const captured: Captured[] = [];
    const provider = new SesMailProvider(fakeClient(captured));

    await provider.send({
      ...baseMessage,
      attachments: [
        { filename: 'sales.csv', content: 'date,total\n2026-08-31,25000', contentType: 'text/csv' },
      ],
    });

    const raw = (
      captured[0]!.input as { Content: { Raw: { Data: Buffer } } }
    ).Content.Raw.Data.toString('utf8');
    expect(raw).toContain('sales.csv');
    expect(raw).toContain('text/csv');
    // multipart/mixed is what actually makes the attachment an attachment.
    expect(raw).toContain('multipart/mixed');
  });

  it('RFC-2047 encodes a non-ASCII subject rather than emitting raw bytes', async () => {
    const captured: Captured[] = [];
    const provider = new SesMailProvider(fakeClient(captured));

    // A Lao subject is the normal case for this product, not an edge case.
    await provider.send({ ...baseMessage, subject: 'ຕັ້ງລະຫັດຜ່ານໃໝ່' });

    const raw = (
      captured[0]!.input as { Content: { Raw: { Data: Buffer } } }
    ).Content.Raw.Data.toString('utf8');
    expect(raw).toMatch(/Subject: =\?UTF-8\?/i);
  });

  it('omits ConfigurationSetName when none is configured', async () => {
    const captured: Captured[] = [];
    await new SesMailProvider(fakeClient(captured)).send(baseMessage);
    expect(captured[0]!.input).not.toHaveProperty('ConfigurationSetName');
  });

  it('maps tags to EmailTags', async () => {
    const captured: Captured[] = [];
    await new SesMailProvider(fakeClient(captured)).send({
      ...baseMessage,
      tags: { template: 'password-reset', locale: 'lo' },
    });
    expect(captured[0]!.input.EmailTags).toEqual([
      { Name: 'template', Value: 'password-reset' },
      { Name: 'locale', Value: 'lo' },
    ]);
  });

  it('does not swallow a provider rejection', async () => {
    const client = {
      send: jest.fn(async () => {
        throw Object.assign(new Error('MessageRejected'), { name: 'MessageRejected' });
      }),
    } as unknown as SESv2Client;

    await expect(new SesMailProvider(client).send(baseMessage)).rejects.toThrow('MessageRejected');
  });
});
