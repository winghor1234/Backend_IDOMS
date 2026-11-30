import dns from 'node:dns/promises';
import net from 'node:net';
import { disconnectPrisma } from '@/infra/prisma/client';
import {
  getWorkerMailProvider,
  resolveEmailConfig,
  type ResolvedEmailConfig,
  type ResolvedField,
} from '@/workers/email/mail-provider';

/**
 * Five checks that answer "why is mail not sending", in the order the failures actually
 * happen: is the config shaped like SMTP config, does the hostname resolve, is the port
 * reachable, do the credentials authenticate, and — last — what is in force.
 *
 *   npx tsx --env-file=.env scripts/smtp-doctor.ts
 *
 * Ported from the deleted hankha-email-send repo, with the one change the merge makes
 * possible and necessary: it reads the SAME resolver the running worker reads
 * (`resolveEmailConfig`, database -> .env -> default), not `process.env` directly. That
 * distinction is the entire point. The old script could only ever describe the file on
 * disk, so on a host where the platform console had saved an SMTP account into Postgres it
 * would confidently validate settings that nothing was using — and print a green tick above
 * a mailbox that stayed empty. Every line below reports WHICH LAYER answered.
 *
 * It sends nothing. `verify()` is EHLO + STARTTLS + AUTH and stops there, so this is safe to
 * run against production credentials without putting a test message in a customer's inbox.
 */

/**
 * A check that failed, as opposed to the script itself breaking.
 *
 * The distinction earns its keep at the bottom of the file: a wrong port is a RESULT and
 * deserves one red line, while a stack trace under it reads as "the doctor is broken too"
 * and sends the reader to the wrong problem entirely.
 */
class CheckFailed extends Error {}

function fail(message: string): never {
  console.error(`✗ ${message}`);
  // Thrown rather than exited, so the single shutdown path at the bottom closes Prisma
  // exactly once. `process.exit` here would race the disconnect and leak the connection.
  throw new CheckFailed(message);
}

function pass(message: string): void {
  console.log(`✓ ${message}`);
}

/** `the database` / `.env` / `the built-in default` — the provenance is half the diagnosis. */
function sourceOf<T>(field: ResolvedField<T>): string {
  if (field.source === 'database') return 'the database';
  if (field.source === 'environment') return '.env';
  return 'the built-in default';
}

/** `smtp.gmail.com (from the database)`. An unset optional renders as `(unset)`. */
function withSource<T>(field: ResolvedField<T>, rendered?: string): string {
  const shown = rendered ?? (field.value === undefined || field.value === null ? '(unset)' : String(field.value));
  return `${shown} (from ${sourceOf(field)})`;
}

function checkConfigShape(config: ResolvedEmailConfig): { host: string; port: number } | null {
  console.log('\n[1/5] Config shape');

  if (config.provider.value !== 'smtp') {
    // Not a failure. `ses` is what production runs, and it has no host, port or handshake —
    // there is nothing here for this script to check, and saying so beats four confusing
    // red crosses.
    console.log(`  The mail provider is "${config.provider.value}", from ${sourceOf(config.provider)}.`);
    console.log(
      '  This script only diagnoses SMTP. For SES, check SES_ACCESS_KEY_ID / SES_REGION and\n' +
        '  that the sender identity is verified — note the AWS account is still in the\n' +
        '  sandbox, so every recipient must be verified too.',
    );
    return null;
  }

  const host = config.host.value;
  if (!host) {
    fail('SMTP host is empty. Set SMTP_HOST, or fill it in on the platform console\'s notify settings.');
  }
  if (host.includes('@')) {
    fail(`SMTP host is "${host}" — that is an email address, not a hostname. Did you mean smtp.gmail.com?`);
  }
  pass(`host = ${withSource(config.host, host)}`);

  const port = config.port.value;
  if (![587, 465, 25, 1025, 1026].includes(port)) {
    // 1025/1026 are Mailhog — the local compose maps 1026 on the host. Rejecting them would
    // make this script useless for exactly the setup most people run it against.
    fail(`port is ${port}. Expected 587 (STARTTLS), 465 (implicit TLS), 25, or 1025/1026 for Mailhog.`);
  }
  pass(`port = ${withSource(config.port)}`);

  const secure = config.secure.value;
  if (port === 465 && !secure) {
    fail('port 465 is implicit TLS but secure is false — the handshake will fail with a TLS version error.');
  }
  if (port === 587 && secure) {
    fail('port 587 uses STARTTLS, which needs secure=false; nodemailer negotiates the upgrade itself.');
  }
  pass(`secure = ${withSource(config.secure)}`);

  const user = config.user.value;
  const isMailhog = host === 'localhost' || host === '127.0.0.1' || host === 'mailhog';
  if (!user) {
    if (isMailhog) {
      // Mailhog accepts anything and authenticates nobody. Demanding credentials here would
      // fail the one configuration that is definitely correct.
      pass('user = (none — Mailhog needs no credentials)');
    } else {
      fail(
        'SMTP user is empty, so no credentials are sent. A real server answers that with ' +
          '"530 5.7.0 Authentication Required".',
      );
    }
  } else {
    pass(`user = ${withSource(config.user, user)}`);
  }

  const password = config.password.value;
  if (user && !password) {
    fail('a user is set but the password is empty. For Gmail, generate an app password at myaccount.google.com/apppasswords');
  }
  if (password) {
    // A warning, not a failure: 16 characters is a GMAIL app-password rule, and this backend
    // talks to whatever SMTP server it is pointed at. The old script hard-failed here, which
    // would reject a perfectly good Mailgun or Postmark credential.
    if (/gmail|google/i.test(host) && password.replace(/\s/g, '').length !== 16) {
      console.warn(
        `⚠ the password is ${password.replace(/\s/g, '').length} characters after stripping whitespace; a Gmail app ` +
          'password is exactly 16. Check for a copy-paste error.',
      );
    }
    pass(`password = ${'*'.repeat(Math.min(password.length, 24))} (from ${sourceOf(config.password)})`);
  }

  const from = config.defaultFrom.value;
  const fromAddress = from.match(/<([^>]+)>/)?.[1] ?? from;
  const fromDomain = fromAddress.split('@')[1];
  const userDomain = user?.split('@')[1];
  if (user && fromDomain && userDomain && fromDomain !== userDomain) {
    console.warn(
      `⚠ the From domain (${fromDomain}) differs from the authenticated user's domain (${userDomain}). ` +
        'Gmail rewrites or rejects that — set the default From to an address on the same domain.',
    );
  } else {
    pass(`from = ${withSource(config.defaultFrom, from)}`);
  }

  return { host, port };
}

async function checkDns(host: string): Promise<void> {
  console.log('\n[2/5] DNS resolution');
  try {
    const result = await dns.lookup(host);
    pass(`${host} -> ${result.address}`);
  } catch (error) {
    fail(`DNS lookup failed for "${host}": ${(error as Error).message}. Check the hostname is real.`);
  }
}

function checkTcp(host: string, port: number): Promise<void> {
  console.log('\n[3/5] TCP reachability');
  return new Promise((resolve) => {
    const socket = net.connect({ host, port, timeout: 6000 });
    socket.once('connect', () => {
      pass(`connected to ${host}:${port}`);
      socket.destroy();
      resolve();
    });
    socket.once('timeout', () => {
      socket.destroy();
      fail(`connection to ${host}:${port} timed out after 6s. The port may be blocked by a firewall or ISP.`);
    });
    socket.once('error', (error) => {
      fail(`connection to ${host}:${port} failed: ${(error as Error).message}`);
    });
  });
}

/**
 * The server's own words, translated.
 *
 * Every one of these was a real afternoon lost. An SMTP error code is precise and almost
 * never says which of your settings produced it, so the mapping is the useful part.
 */
const ERROR_HINTS: Array<{ match: RegExp; hint: string }> = [
  { match: /ENOTFOUND/, hint: 'the host is wrong — it may still be an email address rather than a hostname.' },
  {
    match: /ETIMEDOUT|ECONNREFUSED/,
    hint: 'the port is blocked, or port and secure disagree (587 wants false, 465 wants true).',
  },
  { match: /530[- ]5\.7\.0/, hint: 'no credentials were sent — the user is empty.' },
  {
    match: /535[- ]5\.7\.8/,
    hint: 'wrong app password, 2FA is not enabled on the Google account, or the account password was used instead of an app password.',
  },
  { match: /wrong version number/i, hint: 'TLS mismatch — secure=true on port 587, or secure=false on port 465.' },
  {
    match: /553[- ]5\.7\.0/,
    hint: 'the From address is not the authenticated account — the server refuses to send as an unverified sender.',
  },
];

async function checkHandshake(): Promise<void> {
  console.log('\n[4/5] SMTP handshake (EHLO + STARTTLS + AUTH — no message is sent)');

  // The provider the WORKER would build, from the same resolved config — not a second
  // transport constructed here. A doctor that builds its own client can pass while the
  // thing that actually sends is misconfigured.
  const provider = await getWorkerMailProvider();
  const verify = (provider as unknown as { transporter?: { verify?: () => Promise<unknown> } }).transporter?.verify;
  if (typeof verify !== 'function') {
    fail(`the "${provider.driver}" provider exposes no verify(); there is no handshake to test.`);
  }

  try {
    await verify.call((provider as unknown as { transporter: unknown }).transporter);
    pass('the server accepted the handshake and the credentials.');
  } catch (error) {
    const message = (error as Error).message;
    console.error(`✗ handshake failed: ${message}`);
    const hint = ERROR_HINTS.find((entry) => entry.match.test(message));
    if (hint) console.error(`  → ${hint.hint}`);
    throw new CheckFailed(message);
  }
}

function printResolvedConfig(config: ResolvedEmailConfig): void {
  console.log('\n[5/5] What is actually in force');
  console.log({
    databaseRevision: config.revision,
    provider: withSource(config.provider),
    host: withSource(config.host),
    port: withSource(config.port),
    secure: withSource(config.secure),
    user: withSource(config.user),
    password: config.password.value ? withSource(config.password, '••••••••') : '(unset)',
    defaultFrom: withSource(config.defaultFrom),
    replyTo: withSource(config.replyTo),
    brandName: withSource(config.brandName),
  });
  if (config.revision === null) {
    console.log(
      '\nNo row in platform_notify_config, so every value above came from .env or a default.\n' +
        'Saving the notify settings in the platform console creates that row and takes precedence.',
    );
  }
}

async function runSmtpDoctor(): Promise<void> {
  const config = await resolveEmailConfig();
  const smtp = checkConfigShape(config);
  // Null means the provider is not SMTP — checkConfigShape said so and there is nothing
  // left to test. Not a failure: this is what a healthy SES deployment looks like.
  if (!smtp) return;
  const { host, port } = smtp;
  await checkDns(host);
  await checkTcp(host, port);
  await checkHandshake();
  printResolvedConfig(config);
  console.log('\nAll checks passed. SMTP is configured correctly and the server accepted the handshake.');
}

runSmtpDoctor().then(
  async () => {
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  },
  async (error: unknown) => {
    // A failed CHECK has already printed its one line and its hint. Anything else is the
    // script itself falling over, and there the stack is the whole point.
    if (!(error instanceof CheckFailed)) console.error('\nUnexpected error:', error);
    await disconnectPrisma().catch(() => undefined);
    process.exit(1);
  },
);
