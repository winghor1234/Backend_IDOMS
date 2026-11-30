import { env } from '@/config/env';
import { BadRequestError } from '@/common/errors';
import { notifyConfigRepository } from '@/modules/platform-admin/notify-config.repository';
import { resolveLocale, type ResolveLocaleInput } from './locale';
import { publishNotification } from './notify.publisher';

/**
 * The WhatsApp producer.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * THIS BUILDS THE PIPE, NOT THE PRODUCT — DELIBERATELY
 *
 *   The backend has no WhatsApp features beyond the platform console's session, destination
 *   and test-send screens. `Customer.whatsapp_number` is a stored contact field nothing reads.
 *
 *   So `notify-whatsapp` carries ONE payload type: generic `text`. No typed document payloads:
 *   those need a product decision about what WhatsApp is for, and baking a guess into the wire
 *   contract now is the expensive mistake — a typed payload is easy to add and very hard to
 *   remove once three services parse it.
 *
 *   When that decision comes, `notifyUsers()` in `notification.service.ts` is the single
 *   choke point for adding a channel.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

export interface SendWhatsAppTextInput extends ResolveLocaleInput {
  /** E.164 preferred. The worker normalizes to a chat id; it does not validate reachability. */
  to: string;
  text: string;
}

export interface QueuedWhatsApp {
  messageId: string;
  /** False means the relay will publish it shortly — never that anything was lost. */
  enqueued: boolean;
}

/**
 * Queue one WhatsApp message.
 *
 * There is no inline fallback: unlike email there was never a synchronous path to fall back
 * to. With `NOTIFY_QUEUE=false` this throws rather than silently dropping the message, because
 * a caller that reaches here has explicitly asked to send something.
 */
export async function sendWhatsAppText(input: SendWhatsAppTextInput): Promise<QueuedWhatsApp> {
  if (!env.NOTIFY_QUEUE) {
    throw new Error('WhatsApp sending requires NOTIFY_QUEUE=true — there is no inline path.');
  }
  const { locale, timeZone } = await resolveLocale(input);
  const result = await publishNotification({
    channel: 'WHATSAPP',
    locale,
    timeZone,
    organizationId: input.organizationId ?? null,
    userId: input.userId ?? null,
    payload: { type: 'text', to: input.to, text: input.text },
  });
  return { messageId: result.messageId, enqueued: result.enqueued };
}

export interface SendWhatsAppToDestinationInput extends ResolveLocaleInput {
  /** A `platform_whatsapp_destination.key`, e.g. `system-alerts`. */
  destinationKey: string;
  text: string;
}

/**
 * Queue one WhatsApp message to a NAMED destination.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THE KEY IS RESOLVED HERE AND NOT IN THE WORKER
 *
 *   Same reason `locale` is: resolution needs the database, and the workers deliberately
 *   have no per-message access to it. The resolved JID travels inside the sealed payload's
 *   `to`, which the contract already types as a plain string — so "group ids live in the
 *   database" costs no contract change, no `sync.sh` run, and no version bump.
 *
 *   It also means a caller names an INTENT (`system-alerts`) rather than an address. Moving a
 *   notification to a different group is then a row edit, and a producer can never be the
 *   reason a message went to the wrong chat.
 * ─────────────────────────────────────────────────────────────────────────────────────
 *
 * A missing or disabled key is a 400, not a silent drop: the caller asked to send something
 * to a destination that this deployment does not have, and quietly succeeding would make
 * "nobody got the alert" invisible until somebody noticed the absence of messages.
 */
export async function sendWhatsAppToDestination(
  input: SendWhatsAppToDestinationInput,
): Promise<QueuedWhatsApp> {
  const destination = await notifyConfigRepository.findEnabledDestinationByKey(
    input.destinationKey,
  );
  if (!destination) {
    throw new BadRequestError(
      `No enabled WhatsApp destination named "${input.destinationKey}". ` +
        'Add or re-enable it under Notification settings → Destinations.',
    );
  }
  const { destinationKey: _key, ...rest } = input;
  return sendWhatsAppText({ ...rest, to: destination.jid });
}
