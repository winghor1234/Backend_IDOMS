import { MailRejectedError } from '@/common/errors';
import { asMailRejection } from '@/infra/mail/rejection';

/**
 * The invariant worth pinning: a failure the PROVIDER blames on the client becomes a 422
 * carrying its reason, and everything else stays whatever it was (a 500). Getting this
 * backwards in either direction is the bug — a 500 for a typo tells the operator the
 * server is broken, and a 422 for an outage tells them their input was wrong.
 */

/** Shaped like a real AWS SDK v3 modelled error: name, $fault, and $metadata. */
function awsErr(name: string, httpStatusCode: number, fault: 'client' | 'server', msg?: string) {
  return Object.assign(new Error(msg ?? name), {
    name,
    $fault: fault,
    $metadata: { httpStatusCode },
  });
}

/** The exact SES failure that started this: sandboxed account, unverified recipient. */
const SES_UNVERIFIED = awsErr(
  'MessageRejected',
  400,
  'client',
  'Email address is not verified. The following identities failed the check in region AP-SOUTHEAST-2: someone@example.com',
);

describe('asMailRejection', () => {
  it('converts a client-fault provider rejection into a 422 that carries the reason', () => {
    const rejection = asMailRejection(SES_UNVERIFIED, 'ses', 'someone@example.com');

    expect(rejection).toBeInstanceOf(MailRejectedError);
    expect(rejection?.statusCode).toBe(422);
    expect(rejection?.code).toBe('mail_rejected');
    // The provider's own sentence has to survive to `message`: for a 4xx that is what
    // `errorHandler` puts on the wire as `detail`, and it is the only thing that tells the
    // operator WHICH address to fix.
    expect(rejection?.message).toContain('Email address is not verified');
    expect(rejection?.message).toContain('someone@example.com');
    expect(rejection?.details).toEqual({
      provider: 'ses',
      reason: SES_UNVERIFIED.message,
      recipients: ['someone@example.com'],
    });
  });

  it('normalizes a single recipient and a list the same way', () => {
    const one = asMailRejection(SES_UNVERIFIED, 'ses', 'a@example.com');
    const many = asMailRejection(SES_UNVERIFIED, 'ses', ['a@example.com', 'b@example.com']);

    expect((one?.details as { recipients: string[] }).recipients).toEqual(['a@example.com']);
    expect((many?.details as { recipients: string[] }).recipients).toEqual([
      'a@example.com',
      'b@example.com',
    ]);
  });

  it('leaves provider-side and unrecognized failures alone, so they stay a 500', () => {
    // A server fault is not the caller's problem — reporting it as 422 would tell an
    // operator to fix an address that was never wrong.
    expect(asMailRejection(awsErr('InternalFailure', 500, 'server'), 'ses', 'a@b.co')).toBeNull();
    // Bugs and non-errors carry no status at all.
    expect(asMailRejection(new Error('undefined is not a function'), 'ses', 'a@b.co')).toBeNull();
    expect(asMailRejection(null, 'ses', 'a@b.co')).toBeNull();
    expect(asMailRejection('nope', 'ses', 'a@b.co')).toBeNull();
  });

  it('defers to isTransient, including for throttles that are also client-attributable', () => {
    // 429 is a 4xx AND retryable. `retry.ts` owns it; calling it a 422 would hand the
    // caller a "fix your request" for something that fixes itself.
    const throttled = awsErr('ThrottlingException', 429, 'client');
    expect(asMailRejection(throttled, 'ses', 'a@b.co')).toBeNull();

    // SES's daily quota is deliberately in the same bucket — retried, then a 500. It
    // deserves a 429 eventually, but never a 422.
    const quota = awsErr('LimitExceededException', 400, 'client');
    expect(asMailRejection(quota, 'ses', 'a@b.co')).toBeNull();
  });

  it('reads a bare HTTP status when there is no $fault tag (Resend)', () => {
    const resend = Object.assign(new Error('Resend send failed (422): bad address'), {
      statusCode: 422,
    });
    expect(asMailRejection(resend, 'resend', 'a@b.co')?.statusCode).toBe(422);

    const outage = Object.assign(new Error('Resend send failed (503): upstream'), {
      statusCode: 503,
    });
    expect(asMailRejection(outage, 'resend', 'a@b.co')).toBeNull();
  });

  it('inverts the convention for SMTP, where 5xx is the permanent refusal', () => {
    // nodemailer surfaces the SMTP reply code. 550 is "no such mailbox" — permanent, and
    // the caller's to fix. 451 is "try later", which `isTransient` does not claim (it is
    // not a modelled name or an HTTP status), so it must not be reported as the caller's
    // fault either.
    const noMailbox = Object.assign(new Error('550 5.1.1 recipient rejected'), {
      responseCode: 550,
    });
    expect(asMailRejection(noMailbox, 'smtp', 'a@b.co')?.code).toBe('mail_rejected');

    const tryLater = Object.assign(new Error('451 4.7.1 greylisted'), { responseCode: 451 });
    expect(asMailRejection(tryLater, 'smtp', 'a@b.co')).toBeNull();
  });

  it('caps a runaway provider message and falls back to the error name', () => {
    const shouty = Object.assign(new Error('x'.repeat(900)), { statusCode: 400 });
    const reason = (asMailRejection(shouty, 'resend', 'a@b.co')?.details as { reason: string })
      .reason;
    expect(reason.length).toBeLessThanOrEqual(401);
    expect(reason.endsWith('…')).toBe(true);

    const nameless = Object.assign(new Error(''), { name: 'MessageRejected', statusCode: 400 });
    expect(
      (asMailRejection(nameless, 'ses', 'a@b.co')?.details as { reason: string }).reason,
    ).toBe('MessageRejected');
  });

  it('keeps the original error reachable as `cause`', () => {
    expect(asMailRejection(SES_UNVERIFIED, 'ses', 'a@b.co')?.cause).toBe(SES_UNVERIFIED);
  });
});
