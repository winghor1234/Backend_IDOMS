import type { MessageChannel } from '@/generated/prisma/client';
import { AuditAction } from '@/generated/prisma/client';
import { AUDIT_ENTITY, recordAudit } from '@/common/audit';
import { BadRequestError } from '@/common/errors';
import { env } from '@/config/env';
import { getMailProvider } from '@/infra/mail';
import { sendGeneric } from '@/infra/notify/notify.email';
import { type ChannelRepository, channelRepository } from '@/modules/messaging/channel.repository';
import {
  defaultEnabled,
  type EmailConfig,
  emailConfigOf,
  fromHeader,
  type SmsConfig,
  smsConfigOf,
} from '@/modules/messaging/channel.rules';
import { addressProblem } from '@/modules/messaging/messaging.rules';
import type { ChannelSettingsInput, TestChannelInput, TestTemplateInput } from '@/modules/messaging/messaging.schema';
import { type SmsProvider, smsProvider } from '@/modules/messaging/sms.provider';

export interface ChannelSettings {
  sms: SmsConfig & { enabled: boolean };
  email: EmailConfig & { enabled: boolean };
}

/** What the settings page shows: the saved part plus the read-only server facts. */
export interface ChannelSettingsView extends ChannelSettings {
  server: {
    sms_provider: string;
    sms_configured: boolean;
    sms_api_key_set: boolean;
    mail_provider: string;
    smtp_host: string | null;
    smtp_port: number;
    smtp_password_set: boolean;
    from_email: string | null;
  };
}

export interface Outgoing {
  organization_id: bigint;
  channel: MessageChannel;
  address: string;
  subject: string | null;
  body: string;
}

/** A failed send, with the code the failed queue explains ("ສາເຫດ"). */
export class SendError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const FOOTER = 'ກົມກວດກາສິ່ງແວດລ້ອມ · ກະລຸນາຢ່າຕອບກັບອີເມວນີ້';

/** The email body: the message, escaped, line by line, with the department's footer. */
export function emailHtml(body: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return (
    `<div style="font-family:sans-serif;font-size:15px;line-height:1.6">${esc(body).replace(/\n/g, '<br>')}` +
    `<p style="color:#6b7280;font-size:13px;margin-top:24px">${esc(FOOTER)}</p></div>`
  );
}

/** ຊ່ອງທາງການສົ່ງ: settings, and the one place that talks to the SMS gateway and the mail server. */
export class ChannelService {
  constructor(
    private readonly repo: ChannelRepository = channelRepository,
    private readonly sms: SmsProvider = smsProvider,
  ) {}

  async settings(organizationId: bigint): Promise<ChannelSettings> {
    const rows = await this.repo.settings(organizationId);
    const row = (c: MessageChannel) => rows.find((r) => r.channel === c);
    const enabled = (c: MessageChannel) => row(c)?.enabled ?? defaultEnabled(c, this.sms.configured);
    return {
      sms: { enabled: enabled('SMS'), ...smsConfigOf(row('SMS')?.config) },
      email: { enabled: enabled('EMAIL'), ...emailConfigOf(row('EMAIL')?.config) },
    };
  }

  async enabledChannels(organizationId: bigint): Promise<MessageChannel[]> {
    const s = await this.settings(organizationId);
    return [...(s.sms.enabled ? (['SMS'] as const) : []), ...(s.email.enabled ? (['EMAIL'] as const) : [])];
  }

  async view(organizationId: bigint): Promise<ChannelSettingsView> {
    return {
      ...(await this.settings(organizationId)),
      server: {
        sms_provider: this.sms.name,
        sms_configured: this.sms.configured,
        sms_api_key_set: !!env.SMS_API_KEY,
        mail_provider: env.mailProvider,
        smtp_host: env.SMTP_HOST ?? null,
        smtp_port: env.SMTP_PORT,
        smtp_password_set: !!env.SMTP_PASS,
        from_email: env.mailDefaultFrom ?? null,
      },
    };
  }

  async save(organizationId: bigint, userId: bigint, input: ChannelSettingsInput): Promise<ChannelSettingsView> {
    const before = await this.settings(organizationId);
    const { enabled: smsOn, ...sms } = input.sms;
    const { enabled: mailOn, ...email } = input.email;
    await this.repo.save(organizationId, userId, 'SMS', smsOn, sms);
    await this.repo.save(organizationId, userId, 'EMAIL', mailOn, email);
    recordAudit({
      action: AuditAction.UPDATE,
      entityType: AUDIT_ENTITY.SETTING,
      entityId: organizationId,
      entityLabel: 'notification channels',
      before: { ...before },
      after: { ...input },
    });
    return this.view(organizationId);
  }

  /**
   * Send one message now. Throws `SendError` — NO_ADDRESS / BAD_ADDRESS / NO_PROVIDER / CHANNEL_OFF
   * are for a person to fix; anything else (SEND_ERROR) may pass on a later try.
   */
  async deliver(m: Outgoing, settings?: ChannelSettings): Promise<void> {
    const problem = addressProblem(m.channel, m.address);
    if (problem) throw new SendError(problem, problem === 'NO_ADDRESS' ? 'No address for this channel' : 'Address is not valid');
    const s = settings ?? (await this.settings(m.organization_id));
    if (m.channel === 'SMS') {
      if (!s.sms.enabled) throw new SendError('CHANNEL_OFF', 'SMS is switched off');
      if (!this.sms.configured) throw new SendError('NO_PROVIDER', 'No SMS provider is configured');
      await this.attempt(() => this.sms.send(m.address.replace(/\s/g, ''), m.body, s.sms.sender_id));
      return;
    }
    if (!s.email.enabled) throw new SendError('CHANNEL_OFF', 'Email is switched off');
    const mail = { to: m.address, subject: m.subject ?? '', html: emailHtml(m.body), text: `${m.body}\n\n${FOOTER}` };
    const from = fromHeader(s.email.from_name, env.mailDefaultFrom);
    await this.attempt(() =>
      env.NOTIFY_QUEUE
        ? sendGeneric({ ...mail, organizationId: m.organization_id })
        : getMailProvider().send({ ...mail, ...(from ? { from } : {}) }),
    );
  }

  private async attempt(send: () => Promise<unknown>): Promise<void> {
    try {
      await send();
    } catch (err) {
      throw new SendError('SEND_ERROR', err instanceof Error ? err.message.slice(0, 450) : 'Send failed');
    }
  }

  /** "ສົ່ງທົດສອບ" on the settings page — not logged as a message. */
  async test(organizationId: bigint, input: TestChannelInput): Promise<{ ok: true }> {
    await this.trySend({
      organization_id: organizationId,
      channel: input.channel,
      address: input.to,
      subject: 'ທົດສອບການສົ່ງ',
      body: 'ຂໍ້ຄວາມທົດສອບຈາກລະບົບຕິດຕາມພັນທະ.',
    });
    return { ok: true };
  }

  /** "ສົ່ງທົດສອບຫາຂ້ອຍ" from the template form: to the signed-in user's own email / phone. */
  async testToMe(organizationId: bigint, userId: bigint, input: TestTemplateInput, body: string, subject: string): Promise<{ to: string }> {
    const me = await this.repo.userContact(userId);
    const to = (input.channel === 'SMS' ? me?.phone : me?.email)?.trim() ?? '';
    if (!to) throw new BadRequestError(input.channel === 'SMS' ? 'Your profile has no phone number' : 'Your profile has no email');
    await this.trySend({ organization_id: organizationId, channel: input.channel, address: to, subject, body });
    return { to };
  }

  private async trySend(m: Outgoing): Promise<void> {
    try {
      await this.deliver(m);
    } catch (err) {
      if (err instanceof SendError) throw new BadRequestError(err.message);
      throw err;
    }
  }
}

export const channelService = new ChannelService();
