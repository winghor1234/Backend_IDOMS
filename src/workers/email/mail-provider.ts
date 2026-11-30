import { createHash } from 'node:crypto';
import { createTransport } from 'nodemailer';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { prisma } from '@/infra/prisma/client';
import { getMailProvider } from '@/infra/mail';
import type { MailDriver, MailProvider } from '@/infra/mail/mail.interface';
import { SmtpMailProvider } from '@/infra/mail/providers/smtp.provider';
import { ConsoleMailProvider } from '@/infra/mail/providers/console.provider';
import { sealedSchema, unseal } from '@/infra/notify/contract/notify.contract';
import { getSealKey } from '@/infra/notify/seal-key';

/**
 * Which mail transport this worker should be using RIGHT NOW.
 *
 * PRECEDENCE: database, then .env, then a hard default.
 *
 * A fresh deployment sends on the .env it already has, before anyone opens the settings
 * screen. Clearing a field in the UI hands it BACK to .env rather than breaking sending.
 * And `email_enabled = false` — the default — makes the whole database block inert in one
 * click, which is the rollback for a bad SMTP account: nobody has to blank six inputs
 * under pressure.
 *
 * The database can only express `smtp` and `console`, because that is all the settings
 * screen offers. That is deliberate and it matters here: production runs `MAIL_PROVIDER=ses`,
 * and with `email_enabled = false` this falls straight through to `getMailProvider()` — the
 * same SES/Resend/SMTP/console factory the inline path has always used. Absorbing this
 * worker into the backend is what makes that possible; as a separate service it could only
 * ever speak SMTP, and its own prod ConfigMap still said `SMTP_HOST: CHANGEME`.
 */

export type ConfigSource = 'database' | 'environment' | 'default';

export interface ResolvedField<T> {
  value: T;
  source: ConfigSource;
}

export interface ResolvedEmailConfig {
  /** Null when nothing came from the database — i.e. pure .env. */
  revision: number | null;
  provider: ResolvedField<MailDriver>;
  host: ResolvedField<string | undefined>;
  port: ResolvedField<number>;
  secure: ResolvedField<boolean>;
  user: ResolvedField<string | undefined>;
  password: ResolvedField<string | undefined>;
  defaultFrom: ResolvedField<string>;
  replyTo: ResolvedField<string | undefined>;
  brandName: ResolvedField<string | undefined>;
}

/** `db ?? env ?? fallback`, carrying which one answered. */
function pick<T>(
  fromDb: T | null | undefined,
  fromEnv: T | null | undefined,
  fallback: T,
): ResolvedField<T> {
  if (fromDb !== null && fromDb !== undefined && (fromDb as unknown) !== '') {
    return { value: fromDb, source: 'database' };
  }
  if (fromEnv !== null && fromEnv !== undefined && (fromEnv as unknown) !== '') {
    return { value: fromEnv, source: 'environment' };
  }
  return { value: fallback, source: 'default' };
}

type ConfigRow = Awaited<ReturnType<typeof readRow>>;

function readRow() {
  return prisma.platformNotifyConfig.findFirst({ where: { singleton: true } });
}

let cache: { row: ConfigRow; readAt: number } | null = null;

/**
 * The settings row, cached for CONFIG_CACHE_TTL_MS.
 *
 * A read per message would be a Postgres round trip on the hot path for an answer that
 * changes a few times a year. A never-expiring cache would mean the settings screen reports
 * success and changes nothing until the pod restarts. The TTL is the compromise, short
 * enough that an operator who just saved is still watching when it takes effect.
 *
 * A database failure is NOT fatal: it falls back to `.env`, because a worker that stops
 * sending because a settings table was unreachable is strictly worse than one that keeps
 * sending on the configuration it booted with.
 */
async function getRow(): Promise<ConfigRow> {
  const now = Date.now();
  if (cache && now - cache.readAt < env.CONFIG_CACHE_TTL_MS) return cache.row;
  try {
    const row = await readRow();
    cache = { row, readAt: now };
    return row;
  } catch (err) {
    logger.warn(
      { err: err instanceof Error ? err.message : String(err) },
      'notify: could not read platform_notify_config, falling back to env',
    );
    cache = { row: null, readAt: now };
    return null;
  }
}

/** Test seam / settings-save hook: drop the cached row so the next resolve re-reads. */
export function resetEmailConfigCache(): void {
  cache = null;
}

function openPassword(sealedValue: unknown): string | undefined {
  if (sealedValue == null) return undefined;
  const parsed = sealedSchema.safeParse(sealedValue);
  if (!parsed.success) return undefined;
  try {
    const plain = unseal(parsed.data, getSealKey());
    return typeof plain === 'string' ? plain : undefined;
  } catch (err) {
    // A key mismatch here fails EVERY send, so it must be loud. It is not thrown: falling
    // back to the .env password is the better failure, and this line names the cause.
    logger.error(
      { err: err instanceof Error ? err.message : String(err) },
      'notify: could not unseal smtp_password_sealed - is NOTIFY_PAYLOAD_KEY the key that sealed it?',
    );
    return undefined;
  }
}

export async function resolveEmailConfig(): Promise<ResolvedEmailConfig> {
  const row = await getRow();
  // `email_enabled = false` makes the entire database block inert — not merely absent.
  const db = row?.email_enabled ? row : null;

  const dbProvider: MailDriver | null =
    db?.email_provider === 'smtp' || db?.email_provider === 'console' ? db.email_provider : null;

  return {
    revision: db?.revision ?? null,
    provider: pick<MailDriver>(dbProvider, env.mailProvider, 'console'),
    host: pick<string | undefined>(db?.smtp_host, env.SMTP_HOST, undefined),
    port: pick<number>(db?.smtp_port, env.SMTP_PORT, 587),
    secure: pick<boolean>(db?.smtp_secure ?? null, env.SMTP_SECURE, false),
    user: pick<string | undefined>(db?.smtp_user, env.SMTP_USER, undefined),
    password: pick<string | undefined>(
      db ? openPassword(db.smtp_password_sealed) : undefined,
      env.SMTP_PASS,
      undefined,
    ),
    defaultFrom: pick<string>(db?.smtp_from, env.mailDefaultFrom, 'noreply@localhost'),
    replyTo: pick<string | undefined>(db?.mail_reply_to, env.MAIL_REPLY_TO, undefined),
    brandName: pick<string | undefined>(db?.email_brand_name, env.EMAIL_BRAND_NAME, undefined),
  };
}

/**
 * Covers exactly the fields the transport is built from — so editing a reply-to address does
 * not tear down a working connection, and rotating a password does.
 */
export function emailConfigFingerprint(config: ResolvedEmailConfig): string {
  const material = [
    config.provider.value,
    config.host.value ?? '',
    String(config.port.value),
    String(config.secure.value),
    config.user.value ?? '',
    config.password.value ?? '',
    config.defaultFrom.value,
  ].join(' ');
  return createHash('sha256').update(material).digest('hex');
}

let memoized: { provider: MailProvider; fingerprint: string } | null = null;

/**
 * Build the provider the resolved config names; reuse it until that config changes.
 *
 * Rebuilding on EVERY read would be the other failure mode: nodemailer pools connections,
 * and discarding that pool per message turns one TCP+TLS handshake into thousands.
 */
export async function getWorkerMailProvider(): Promise<MailProvider> {
  const config = await resolveEmailConfig();
  const fingerprint = emailConfigFingerprint(config);
  if (memoized && memoized.fingerprint === fingerprint) return memoized.provider;

  const provider = build(config);
  memoized = { provider, fingerprint };
  logger.info(
    { driver: provider.driver, provider_source: config.provider.source, revision: config.revision },
    'notify: mail transport built',
  );
  return provider;
}

function build(config: ResolvedEmailConfig): MailProvider {
  switch (config.provider.value) {
    case 'console':
      return new ConsoleMailProvider();
    case 'smtp':
      // The transporter is injected rather than letting the provider read env, which is what
      // lets a database-sourced host/credential reach nodemailer at all.
      return new SmtpMailProvider(
        createTransport({
          host: config.host.value,
          port: config.port.value,
          secure: config.secure.value,
          ...(config.user.value && config.password.value
            ? { auth: { user: config.user.value, pass: config.password.value } }
            : {}),
        }),
      );
    default:
      // ses / resend: not expressible in the settings row, so they can only have come from
      // `.env` — which is exactly what the API's own factory reads. One construction path
      // for those, shared with the inline send path.
      return getMailProvider();
  }
}

/** Test seam: drop the memoized transport so the next call rebuilds. */
export function resetWorkerMailProvider(): void {
  memoized = null;
}
