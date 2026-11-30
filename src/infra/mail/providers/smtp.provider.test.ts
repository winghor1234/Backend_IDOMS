import { jest } from '@jest/globals';
import type { Transporter } from 'nodemailer';
import { SmtpMailProvider } from '@/infra/mail/providers/smtp.provider';

/**
 * SMTP exists to prove the adapter boundary is real: the same rendered message must go
 * out through nodemailer with no caller change. It is also the local Mailhog path, so
 * a break here means nobody can eyeball a template in a real client.
 */
describe('SmtpMailProvider', () => {
  function fakeTransport(sent: Record<string, unknown>[]): Transporter {
    return {
      sendMail: jest.fn(async (opts: Record<string, unknown>) => {
        sent.push(opts);
        return { messageId: '<smtp-1@nafri>' };
      }),
    } as unknown as Transporter;
  }

  it('hands subject and both bodies to nodemailer and returns the message id', async () => {
    const sent: Record<string, unknown>[] = [];
    const result = await new SmtpMailProvider(fakeTransport(sent)).send({
      to: 'owner@demo.test',
      subject: 'Reset your password',
      html: '<p>hi</p>',
      text: 'hi',
    });

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'owner@demo.test',
      subject: 'Reset your password',
      html: '<p>hi</p>',
      text: 'hi',
    });
    expect(result).toEqual({ provider: 'smtp', providerMessageId: '<smtp-1@nafri>' });
  });

  it('forwards attachments', async () => {
    const sent: Record<string, unknown>[] = [];
    await new SmtpMailProvider(fakeTransport(sent)).send({
      to: 'owner@demo.test',
      subject: 's',
      html: 'h',
      text: 't',
      attachments: [{ filename: 'a.csv', content: 'x', contentType: 'text/csv' }],
    });

    expect(sent[0]!.attachments).toEqual([
      { filename: 'a.csv', content: 'x', contentType: 'text/csv' },
    ]);
  });

  it('propagates a transport failure rather than reporting success', async () => {
    const transport = {
      sendMail: jest.fn(async () => {
        throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      }),
    } as unknown as Transporter;

    await expect(
      new SmtpMailProvider(transport).send({ to: 'a@b.c', subject: 's', html: 'h', text: 't' }),
    ).rejects.toThrow('ECONNREFUSED');
  });
});
