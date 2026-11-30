import {
  emailPayloadSchema,
  whatsappPayloadSchema,
  type NotifyChannel,
  type NotifyPayload,
} from '@/infra/notify/contract/notify.contract';

/**
 * What a platform staffer may read back out of a sealed payload.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS FILE EXISTS
 *
 *   `notification_outbox.payload` is ciphertext for one reason, stated in the model's own
 *   docblock: a password-reset body contains a LIVE reset URL, and the row is kept for
 *   months and copied into every backup — so a plaintext payload would make a database read
 *   an account-takeover primitive.
 *
 *   The send history needs to answer "what did we actually send", and this server holds the
 *   key. Opening the payload and returning it wholesale would hand that same primitive to
 *   anyone with a staff session, and would have quietly undone the seal rather than used it.
 *   So the payload is opened HERE and filtered before it leaves: everything that describes
 *   the message, nothing that acts as a credential.
 *
 * DENY BY DEFAULT
 *
 *   A field absent from `VISIBLE_FIELDS` is omitted. That direction is the whole point —
 *   adding a member to the contract's payload union cannot silently start leaking a new
 *   secret, it can only show too little until someone lists it. `redactionCoverage()` and
 *   the tests beside it fail the day a new type appears with no entry.
 *
 *   The four `*Url` fields (resetUrl, inviteUrl, verifyUrl, invoiceUrl) are the specific
 *   things this must never emit. They are single-use bearer credentials in URL form; a
 *   support agent has no use for the live link, only for knowing that one was sent.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

const VISIBLE_FIELDS: Record<string, readonly string[]> = {
  // No `resetUrl`. Someone holding it IS the account.
  'password-reset': ['to', 'expiresAt'],
  // No `inviteUrl` — an unclaimed invite link creates a member in someone else's org.
  invite: ['to', 'organizationName', 'invitedByName', 'expiresAt', 'isOwner'],
  // No `verifyUrl` — it moves an account to an attacker-controlled address.
  'email-change-verify': ['to'],
  'email-changed-notice': ['to', 'newEmail'],
  // No `invoiceUrl`: it is a signed link to a document about someone's money.
  invoice: [
    'to',
    'reference',
    'issuerName',
    'billedTo',
    'amountDue',
    'dueDate',
    'period',
    'isPaid',
    'attachments',
    'invoiceId',
  ],
  // `generic` is the one payload that carries its own rendered body, and it has no URL
  // field to withhold — what the caller composed is exactly what the reader received.
  generic: ['to', 'subject', 'html', 'text'],
  // WhatsApp. Same shape of decision: the text IS the message.
  text: ['to', 'text'],
};

/**
 * Attachments are references into object storage. `filename` and `contentType` describe the
 * document; `storageKey` fetches it, so it is a capability and stays behind.
 */
const VISIBLE_ATTACHMENT_FIELDS = ['filename', 'contentType'] as const;

export interface RedactedPayload {
  /** Whitelisted fields only. Never contains a `*Url`. */
  fields: Record<string, unknown>;
  /**
   * Names of the fields that were present and withheld, so the UI can say "1 field hidden:
   * resetUrl" instead of presenting a partial payload as if it were the whole message.
   */
  omitted: string[];
}

function redactAttachments(value: unknown): unknown {
  if (!Array.isArray(value)) return value;
  return value.map((item) => {
    if (typeof item !== 'object' || item === null) return item;
    const source = item as Record<string, unknown>;
    const kept: Record<string, unknown> = {};
    for (const field of VISIBLE_ATTACHMENT_FIELDS) {
      if (field in source) kept[field] = source[field];
    }
    return kept;
  });
}

/**
 * Filter one opened payload down to what may be shown.
 *
 * An unknown `type` yields no fields at all and reports every key as omitted. That is the
 * deny-by-default rule doing its job: a payload this file has never heard of is exactly the
 * case where guessing which halves are safe would be how a secret escapes.
 */
export function redactPayload(payload: NotifyPayload): RedactedPayload {
  const source = payload as unknown as Record<string, unknown>;
  const visible = VISIBLE_FIELDS[payload.type] ?? [];
  const fields: Record<string, unknown> = {};
  const omitted: string[] = [];

  for (const [key, value] of Object.entries(source)) {
    if (key === 'type') continue;
    if (!visible.includes(key)) {
      omitted.push(key);
      continue;
    }
    fields[key] = key === 'attachments' ? redactAttachments(value) : value;
  }

  return { fields, omitted };
}

/** Every payload `type` the contract can produce, for the coverage test and for callers. */
export function contractPayloadTypes(channel?: NotifyChannel): string[] {
  const schemas =
    channel === 'EMAIL'
      ? [emailPayloadSchema]
      : channel === 'WHATSAPP'
        ? [whatsappPayloadSchema]
        : [emailPayloadSchema, whatsappPayloadSchema];
  return schemas.flatMap((schema) =>
    schema.options.map((option) => option.shape.type.value as string),
  );
}

/** Types the contract defines that this file has no entry for. Must always be empty. */
export function redactionCoverage(): { covered: string[]; uncovered: string[] } {
  const types = contractPayloadTypes();
  return {
    covered: types.filter((type) => type in VISIBLE_FIELDS),
    uncovered: types.filter((type) => !(type in VISIBLE_FIELDS)),
  };
}

/** Exported for the test that asserts no allowlist ever names a URL-bearing field. */
export const VISIBLE_FIELDS_FOR_TEST = VISIBLE_FIELDS;
