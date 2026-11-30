import { AuditAction, AuditSeverity, Prisma } from '@/generated/prisma/client';
import { BadRequestError, ConflictError, NotFoundError } from '@/common/errors';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { env } from '@/config/env';
import { logger } from '@/config/logger';
import { seal } from '@/infra/notify/contract/notify.contract';
import { getSealKey } from '@/infra/notify/seal-key';
import { sendWhatsAppText } from '@/infra/notify/notify.whatsapp';
import { callNotifyWorker, notifyWorkerBestEffort } from '@/infra/notify/worker-client';
import { notifyConfigRepository } from '@/modules/platform-admin/notify-config.repository';
import {
  assertComposedRecipients,
  emailTestsService,
} from '@/modules/platform-admin/email-tests.service';
import { defaultLocale } from '@/infra/mail/i18n';
import type {
  EmailNotifyTestInput,
  NotifyEmailConfigInput,
  NotifyWhatsappConfigInput,
  WhatsappDestinationInput,
  WhatsappDestinationPatchInput,
  WhatsappTestInput,
} from '@/modules/platform-admin/platform-admin.schema';

/**
 * Platform-wide notification transport config: the SMTP account and the WhatsApp session.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THIS SERVER STORES THE CONFIG; IT DOES NOT USE IT
 *
 *   With `NOTIFY_QUEUE=true` the API sends nothing — it writes outbox rows. The email
 *   worker owns the SMTP transport and hankha-whatsapp-send owns the browser session, and
 *   both read `platform_notify_config` straight out of Postgres — the email worker through
 *   Prisma (it is a second entrypoint on this image), the WhatsApp worker over raw `pg`,
 *   exactly as hankha-notify-console reads `notification_outbox`.
 *
 *   That direction matters. The alternative — this server pushing config to the workers —
 *   fails the requirement the whole stack exists for: a worker restarting during an API
 *   outage would come up with nothing. Reading the table itself, it comes up correct.
 *
 *   So the reload ping below is an OPTIMISATION, not the delivery mechanism. Each worker
 *   re-reads on its own cache TTL regardless; the ping only makes a save apply in a second
 *   instead of in thirty, which is the difference between a settings screen that feels
 *   wired up and one that feels broken.
 *
 * WHAT `effective` IS FOR
 *
 *   A settings page that only echoes the row back cannot tell you whether the value is
 *   actually in force — the whole point of a `db ?? env` fallback is that some fields are
 *   still coming from a file. So the read fans out to both workers' `/internal/config` and
 *   returns what each ACTUALLY resolved, per field, with its source. A worker being down
 *   costs that panel and nothing else.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

// ── the shape the workers report back ──────────────────────────────────────────────────

export type ConfigSource = 'database' | 'environment' | 'default';

export interface EffectiveField {
  value: string | number | boolean | null;
  source: ConfigSource;
}

export interface EffectiveEmailConfig {
  revision: number | null;
  provider: EffectiveField;
  delivers: boolean;
  fields: Record<string, EffectiveField>;
}

export interface EffectiveWhatsappConfig {
  revision: number | null;
  provider: EffectiveField;
  fields: Record<string, EffectiveField>;
}

export interface WhatsappSessionView {
  state: 'BOOTING' | 'READY' | 'FAILED' | 'STOPPED';
  error: string | null;
  qr_available: boolean;
  qr_age_ms: number | null;
  phone: string | null;
  pushname: string | null;
  connection_state: string | null;
  session_id: string | null;
  provider: string;
}

// ── the shape this server returns ──────────────────────────────────────────────────────

export interface NotifyConfigView {
  email: {
    enabled: boolean;
    provider: string | null;
    smtp_host: string | null;
    smtp_port: number | null;
    smtp_secure: boolean | null;
    smtp_user: string | null;
    /** The password itself is NEVER returned — only whether one is stored. */
    smtp_password_set: boolean;
    smtp_from: string | null;
    mail_reply_to: string | null;
    email_brand_name: string | null;
    /** Domains a COMPOSED test email may go to, beyond staff's own addresses. */
    test_recipient_domains: string[];
  };
  whatsapp: {
    enabled: boolean;
    provider: string | null;
    session_id: string | null;
  };
  revision: number;
  updated_at: string | null;
  /** Null when that worker could not be reached; `unavailable` says why. */
  effective: {
    email: EffectiveEmailConfig | null;
    whatsapp: EffectiveWhatsappConfig | null;
    unavailable: { email: string | null; whatsapp: string | null };
  };
}

export interface WhatsappDestinationView {
  id: string;
  key: string;
  label: string;
  jid: string;
  /** Derived, not stored — `@g.us` is a group, `@c.us` one contact. */
  kind: 'group' | 'contact';
  enabled: boolean;
  note: string | null;
  updated_at: string;
}

// ── helpers ────────────────────────────────────────────────────────────────────────────

const GROUP_SUFFIX = '@g.us';
const CONTACT_SUFFIX = '@c.us';

/**
 * Accept what a human can actually paste, and store one canonical JID.
 *
 * The group id arrives from the `/groupid` bot command or the group picker as a full
 * `120363…@g.us`. A phone number arrives however somebody typed it. Normalising both to a
 * JID here means the worker never has to guess which it was holding — the mistake that
 * previously turned every group id into an unroutable `@c.us` contact.
 */
export function normalizeJid(raw: string): string {
  const value = raw.trim();
  const lower = value.toLowerCase();
  if (lower.endsWith(GROUP_SUFFIX) || lower.endsWith(CONTACT_SUFFIX)) {
    const [digits] = lower.split('@');
    if (!digits || !/^\d+(-\d+)?$/.test(digits)) {
      throw new BadRequestError(
        `"${raw}" is not a valid WhatsApp id — the part before @ must be digits.`,
      );
    }
    return lower;
  }
  const digits = value.replace(/[^0-9]/g, '');
  if (digits.length < 8) {
    throw new BadRequestError(
      `"${raw}" is not a WhatsApp destination. Use a group id ending in ${GROUP_SUFFIX}, ` +
        'or an international phone number like +85620xxxxxxx.',
    );
  }
  return `${digits}${CONTACT_SUFFIX}`;
}

function kindOf(jid: string): 'group' | 'contact' {
  return jid.endsWith(GROUP_SUFFIX) ? 'group' : 'contact';
}

function toDestinationView(row: {
  id: bigint;
  key: string;
  label: string;
  jid: string;
  enabled: boolean;
  note: string | null;
  updated_at: Date;
}): WhatsappDestinationView {
  return {
    id: row.id.toString(),
    key: row.key,
    label: row.label,
    jid: row.jid,
    kind: kindOf(row.jid),
    enabled: row.enabled,
    note: row.note,
    updated_at: row.updated_at.toISOString(),
  };
}

/**
 * What an audit row is allowed to see.
 *
 * `smtp_password_sealed` is excluded outright rather than relying on redaction: the
 * recorder blanks fields whose NAME matches password/secret/token, and while this column is
 * named to match, a diff that never contains the ciphertext cannot leak it if that matcher
 * is ever narrowed.
 */
function auditableConfig(row: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!row) return null;
  const { smtp_password_sealed, id, created_at, updated_at, singleton, ...rest } = row;
  return { ...rest, smtp_password_set: smtp_password_sealed != null };
}

// ── service ────────────────────────────────────────────────────────────────────────────

export const notifyConfigService = {
  /**
   * The config as stored, plus what each worker actually has in force.
   *
   * The two worker calls run in parallel and are individually swallowed: this screen has to
   * render — and stay editable — when a worker is down, because "the worker is down" is
   * frequently the reason somebody opened it.
   */
  async get(): Promise<NotifyConfigView> {
    const [row, email, whatsapp] = await Promise.all([
      notifyConfigRepository.findConfig(),
      callNotifyWorker<EffectiveEmailConfig>('email', '/internal/config').then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error: messageOf(error) }),
      ),
      callNotifyWorker<EffectiveWhatsappConfig>('whatsapp', '/internal/config').then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error: messageOf(error) }),
      ),
    ]);

    return {
      email: {
        enabled: row?.email_enabled ?? false,
        provider: row?.email_provider ?? null,
        smtp_host: row?.smtp_host ?? null,
        smtp_port: row?.smtp_port ?? null,
        smtp_secure: row?.smtp_secure ?? null,
        smtp_user: row?.smtp_user ?? null,
        smtp_password_set: row?.smtp_password_sealed != null,
        smtp_from: row?.smtp_from ?? null,
        mail_reply_to: row?.mail_reply_to ?? null,
        email_brand_name: row?.email_brand_name ?? null,
        test_recipient_domains: row?.test_recipient_domains ?? [],
      },
      whatsapp: {
        enabled: row?.whatsapp_enabled ?? false,
        provider: row?.whatsapp_provider ?? null,
        session_id: row?.whatsapp_session_id ?? null,
      },
      revision: row?.revision ?? 0,
      updated_at: row?.updated_at?.toISOString() ?? null,
      effective: {
        email: email.value,
        whatsapp: whatsapp.value,
        unavailable: { email: email.error, whatsapp: whatsapp.error },
      },
    };
  },

  /**
   * Save the email block.
   *
   * `smtp_password` has three meanings, and all three are needed: omitted or empty leaves
   * the stored one alone (so a staffer can fix a typo'd port without re-typing a 16-character
   * app password they may not have to hand), an explicit `null` clears it, and a string
   * replaces it. A two-state field would force one of the first two to be unreachable.
   */
  async updateEmail(input: NotifyEmailConfigInput): Promise<NotifyConfigView> {
    const before = await notifyConfigRepository.findConfig();

    // Three states, all of them needed. Omitted or empty leaves the stored password alone,
    // so a staffer can fix a typo'd port without re-typing a 16-character app password they
    // may not have to hand. An explicit `null` clears it. A string replaces it.
    const sealed: Prisma.InputJsonValue | typeof Prisma.DbNull | undefined =
      input.smtp_password === undefined || input.smtp_password === ''
        ? undefined
        : input.smtp_password === null
          ? Prisma.DbNull
          : (seal(input.smtp_password, getSealKey()) as unknown as Prisma.InputJsonValue);

    const after = await notifyConfigRepository.upsertConfig({
      // Carry the WhatsApp half through untouched — this is a whole-row upsert, so
      // leaving these out would blank the other tab's settings on every email save.
      whatsapp_enabled: before?.whatsapp_enabled ?? false,
      whatsapp_provider: before?.whatsapp_provider ?? null,
      whatsapp_session_id: before?.whatsapp_session_id ?? null,

      email_enabled: input.enabled,
      email_provider: input.provider ?? null,
      smtp_host: input.smtp_host ?? null,
      smtp_port: input.smtp_port ?? null,
      smtp_secure: input.smtp_secure ?? null,
      smtp_user: input.smtp_user ?? null,
      smtp_password_sealed: sealed,
      smtp_from: input.smtp_from ?? null,
      mail_reply_to: input.mail_reply_to ?? null,
      email_brand_name: input.email_brand_name ?? null,
      test_recipient_domains: input.test_recipient_domains ?? [],
    });

    recordAudit({
      action: before ? AuditAction.UPDATE : AuditAction.CREATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: after.id,
      entityLabel: 'Notification settings — email',
      // Re-pointing the sending account changes where every transactional email in the
      // platform comes from. Never routine.
      severity: AuditSeverity.NOTICE,
      organizationId: null,
      before: auditableConfig(before as Record<string, unknown> | null),
      after: auditableConfig(after as unknown as Record<string, unknown>),
    });

    await this.reloadWorkers();
    return this.get();
  },

  async updateWhatsapp(input: NotifyWhatsappConfigInput): Promise<NotifyConfigView> {
    const before = await notifyConfigRepository.findConfig();

    const after = await notifyConfigRepository.upsertConfig({
      email_enabled: before?.email_enabled ?? false,
      email_provider: before?.email_provider ?? null,
      smtp_host: before?.smtp_host ?? null,
      smtp_port: before?.smtp_port ?? null,
      smtp_secure: before?.smtp_secure ?? null,
      smtp_user: before?.smtp_user ?? null,
      // Carried through as-is: this is the WhatsApp tab saving, and it must not disturb —
      // or need to re-seal — a credential it never saw.
      smtp_password_sealed:
        (before?.smtp_password_sealed as Prisma.InputJsonValue | undefined) ?? undefined,
      smtp_from: before?.smtp_from ?? null,
      mail_reply_to: before?.mail_reply_to ?? null,
      email_brand_name: before?.email_brand_name ?? null,

      whatsapp_enabled: input.enabled,
      whatsapp_provider: input.provider ?? null,
      whatsapp_session_id: input.session_id ?? null,
    });

    recordAudit({
      action: before ? AuditAction.UPDATE : AuditAction.CREATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: after.id,
      entityLabel: 'Notification settings — WhatsApp',
      severity: AuditSeverity.NOTICE,
      organizationId: null,
      before: auditableConfig(before as Record<string, unknown> | null),
      after: auditableConfig(after as unknown as Record<string, unknown>),
    });

    await this.reloadWorkers();
    return this.get();
  },

  /**
   * Nudge both workers to re-read. Never throws — see the file docblock: the row is already
   * committed and the TTL will pick it up, so a down worker must not fail a save.
   */
  async reloadWorkers(): Promise<void> {
    const [email, whatsapp] = await Promise.all([
      notifyWorkerBestEffort('email', '/internal/config/reload'),
      notifyWorkerBestEffort('whatsapp', '/internal/config/reload'),
    ]);
    if (email) logger.warn({ err: email }, 'notify-config: email worker reload ping failed');
    if (whatsapp) {
      logger.warn({ err: whatsapp }, 'notify-config: whatsapp worker reload ping failed');
    }
  },

  // ── email ────────────────────────────────────────────────────────────────────

  /**
   * Ask the worker to open an SMTP connection and authenticate. Sends nothing.
   *
   * A `verify()` is the only check that distinguishes "the host is wrong" from "the app
   * password is wrong" without putting a message in somebody's inbox, which is exactly the
   * question a staffer has after typing six fields.
   */
  testEmailConnection(): Promise<{ ok: boolean; latency_ms: number; error: string | null }> {
    return callNotifyWorker('email', '/internal/smtp/verify', { method: 'POST', slow: true });
  },

  // ── whatsapp session ─────────────────────────────────────────────────────────

  whatsappSession(): Promise<WhatsappSessionView> {
    return callNotifyWorker<WhatsappSessionView>('whatsapp', '/internal/session');
  },

  /** The login QR, as a data URL. A credential — the route in front of this is role-gated. */
  whatsappQr(): Promise<{ data_url: string | null; age_ms: number | null; state: string }> {
    return callNotifyWorker('whatsapp', '/internal/qr');
  },

  async restartWhatsappSession(): Promise<WhatsappSessionView> {
    const result = await callNotifyWorker<WhatsappSessionView>(
      'whatsapp',
      '/internal/session/restart',
      { method: 'POST', slow: true },
    );
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityLabel: 'WhatsApp session restarted',
      severity: AuditSeverity.NOTICE,
      organizationId: null,
      summaryKey: 'audit.notify.whatsappSessionRestarted',
    });
    return result;
  },

  async logoutWhatsappSession(): Promise<WhatsappSessionView> {
    const result = await callNotifyWorker<WhatsappSessionView>(
      'whatsapp',
      '/internal/session/logout',
      { method: 'POST', slow: true },
    );
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityLabel: 'WhatsApp session logged out',
      // Logging out invalidates the on-disk profile: somebody must physically scan a QR to
      // restore sending. That is an outage until they do.
      severity: AuditSeverity.WARNING,
      organizationId: null,
      summaryKey: 'audit.notify.whatsappSessionLoggedOut',
    });
    return result;
  },

  /**
   * The groups the linked account is a member of, so a destination can be PICKED rather
   * than typed. A mistyped `120363…` id is otherwise indistinguishable from a correct one
   * until a message silently fails.
   */
  whatsappGroups(): Promise<{ groups: { jid: string; name: string; participants: number }[] }> {
    return callNotifyWorker('whatsapp', '/internal/groups', { slow: true });
  },

  // ── destinations ─────────────────────────────────────────────────────────────

  async listDestinations(): Promise<WhatsappDestinationView[]> {
    const rows = await notifyConfigRepository.listDestinations();
    return rows.map(toDestinationView);
  },

  async createDestination(input: WhatsappDestinationInput): Promise<WhatsappDestinationView> {
    const jid = normalizeJid(input.jid);
    const existing = await notifyConfigRepository.findDestinationByKeyIncludingDeleted(input.key);
    if (existing && existing.deleted_at === null) {
      throw new BadRequestError(
        `A destination named "${input.key}" already exists. Keys are how producers address ` +
          'a chat, so they have to be unique.',
      );
    }

    const row = await notifyConfigRepository.createDestination({
      key: input.key,
      label: input.label,
      jid,
      enabled: input.enabled ?? true,
      note: input.note ?? null,
    });

    recordAudit({
      action: AuditAction.CREATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: row.id,
      entityLabel: `WhatsApp destination — ${row.label}`,
      organizationId: null,
      after: { key: row.key, label: row.label, jid: row.jid, enabled: row.enabled },
    });
    return toDestinationView(row);
  },

  async updateDestination(
    id: bigint,
    input: WhatsappDestinationPatchInput,
  ): Promise<WhatsappDestinationView> {
    const before = await notifyConfigRepository.findDestination(id);
    if (!before) throw new NotFoundError('Destination not found');

    const row = await notifyConfigRepository.updateDestination(id, {
      ...(input.label === undefined ? {} : { label: input.label }),
      ...(input.jid === undefined ? {} : { jid: normalizeJid(input.jid) }),
      ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
      ...(input.note === undefined ? {} : { note: input.note }),
    });

    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: row.id,
      entityLabel: `WhatsApp destination — ${row.label}`,
      organizationId: null,
      before: { key: before.key, label: before.label, jid: before.jid, enabled: before.enabled },
      after: { key: row.key, label: row.label, jid: row.jid, enabled: row.enabled },
    });
    return toDestinationView(row);
  },

  async deleteDestination(id: bigint): Promise<void> {
    const before = await notifyConfigRepository.findDestination(id);
    if (!before) throw new NotFoundError('Destination not found');
    await notifyConfigRepository.softDeleteDestination(id);

    recordAudit({
      action: AuditAction.DELETE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: before.id,
      entityLabel: `WhatsApp destination — ${before.label}`,
      organizationId: null,
      before: { key: before.key, label: before.label, jid: before.jid, enabled: before.enabled },
    });
  },

  /**
   * Send a real WhatsApp message through the real queue.
   *
   * Deliberately NOT a direct provider call: the value of a test is that it exercises the
   * path a production message takes — outbox row, lane, dedupe, circuit breaker, worker —
   * and a bypass would prove only that Chromium is running.
   *
   * `organizationId: null` for the same reason `email-tests` uses it: a staff test must not
   * land on a tenant's usage bill.
   */
  async sendWhatsappTest(
    input: WhatsappTestInput,
  ): Promise<{ message_id: string; enqueued: boolean; to: string }> {
    // Checked here rather than left to the producer's own throw. WhatsApp has no inline
    // path, so `sendWhatsAppText` raises a plain Error when the queue is off — which
    // reaches the console as a bare 500 telling a staffer nothing at all.
    //
    // A 409 rather than the 503 this reads like: `errorHandler` replaces the message of
    // EVERY response at status >= 500 with "Internal server error", deliberately, so a 503
    // here would be exactly as unhelpful as the throw it replaces. The state of the server
    // conflicts with the request, the staffer can act on knowing that, and 4xx is the only
    // tier whose message survives the wire.
    if (!env.NOTIFY_QUEUE) {
      throw new ConflictError(
        'The notification queue is switched off on this server (NOTIFY_QUEUE=false), and ' +
          'WhatsApp has no direct-send path. Turn it on to send.',
      );
    }

    const to = input.destination_key
      ? await resolveDestinationOrThrow(input.destination_key)
      : normalizeJid(input.to as string);

    const result = await sendWhatsAppText({ to, text: input.text, organizationId: null });
    return { message_id: result.messageId, enqueued: result.enqueued, to };
  },

  /**
   * Send a real email through the real queue — the missing half of `test-connection`.
   *
   * `test-connection` opens a socket and authenticates, which answers "are these six
   * fields right" and stops there. It cannot answer the question actually being asked
   * after saving an SMTP account, which is whether a message leaves the building and
   * arrives: a provider can authenticate happily and then refuse, throttle, or silently
   * drop every message. Same reasoning as `sendWhatsappTest` above — the value of a test
   * is that it walks the production path, not a shortcut beside it.
   *
   * Rendering happens in the worker, so this proves the worker's templates too.
   */
  async sendEmailTest(
    input: EmailNotifyTestInput,
  ): Promise<{ message_id: string; enqueued: boolean; to: string; subject: string }> {
    if (!env.NOTIFY_QUEUE) {
      throw new ConflictError(
        'The notification queue is switched off on this server (NOTIFY_QUEUE=false), so ' +
          'this test cannot be queued. Turn it on to send.',
      );
    }

    // The same restriction the composer is under, and for the same reason: this send is
    // caller-addressed and its body is ours only by convention. Routed through the one
    // implementation so widening the allowlist widens both.
    await assertComposedRecipients([input.to]);

    const locale = input.locale ?? defaultLocale();
    const result = await emailTestsService.send({
      template_id: 'custom',
      locale,
      to: [input.to],
      vars: {
        subject: TEST_SEND_SUBJECT,
        body: TEST_SEND_BODY,
      },
    });

    return {
      message_id: result.message_id as string,
      enqueued: true,
      to: input.to,
      subject: result.subject,
    };
  },
};

/**
 * Fixed copy, not composed by the caller.
 *
 * This endpoint sits beside the SMTP form and answers one question — did that account
 * just deliver. Letting it carry a body would make it a second composer with a second
 * set of rules to keep right, while the real one is a click away.
 */
const TEST_SEND_SUBJECT = 'NAFRI delivery test';
const TEST_SEND_BODY =
  'This is a delivery test sent from the NAFRI platform console.\n\n' +
  'It travelled the same path a real notification takes: the outbox, the queue, and the ' +
  'email worker. If you are reading it, that path works end to end.';

async function resolveDestinationOrThrow(key: string): Promise<string> {
  const destination = await notifyConfigRepository.findEnabledDestinationByKey(key);
  if (!destination) {
    throw new BadRequestError(`No enabled WhatsApp destination named "${key}".`);
  }
  return destination.jid;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
