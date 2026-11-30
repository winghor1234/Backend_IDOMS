import { z } from 'zod';
import { zOptionalEmail, zOptionalUsername } from '@/common/validation/blank-to-null';
import { zId, zIdOptional } from '@/common/validation/id-schema';
import { MAIL_LOCALES } from '@/infra/mail/i18n';

/**
 * Zod schemas for the platform-staff console. Mirror the FastAPI reference
 * (`app/platform/admin/schemas.py`) constraints + the SPA write payloads. Body ints
 * arrive as JSON numbers (no coercion); query ints are coerced from strings.
 */

// ── Orgs ──────────────────────────────────────────────────────────────────────
// The org LIST query (`listOrgsQuery`) lives in the "Organization management" section
// below, alongside the rest of the org CRUD it was rebuilt with.

export const orgIdParam = z.object({ id: zId() });

// ── Staff ─────────────────────────────────────────────────────────────────────

export const staffUserIdParam = z.object({ userId: zId() });

/** Descriptive tier only — `requirePlatformStaff` authorizes on the boolean flag. */
export const staffRole = z.enum(['owner', 'operator', 'finance', 'support']);

/**
 * Stricter than the 8-char policy in auth.schema: staff accounts are cross-org and sit
 * outside tenant RBAC entirely, and the console's own form already demands 12.
 */
const staffPassword = z
  .string()
  .min(12, 'Password must be at least 12 characters')
  .max(128, 'Password must be at most 128 characters')
  .refine(
    (v) => /[A-Za-z]/.test(v) && /\d/.test(v),
    'Password must include at least one letter and one digit',
  );

export const inviteStaffSchema = z.object({
  email: z.email(),
  name: z.string().trim().max(80).optional(),
  platform_staff_role: staffRole,
  password: staffPassword,
});

// ── Organization management (staff CRUD + lifecycle) ──────────────────────────

/**
 * Currencies a staff-created org may use. LAK and THB were the whole point of touching
 * this: the self-serve `organization.schema` hardcodes ['USD','EUR','GBP','JPY'], so
 * every org on a product built for the Lao market was forced onto a foreign currency.
 * LAK is zero-fraction — amounts are whole kip, no minor units — which the money layer
 * already knows; this list just has to stop excluding it.
 */
export const ORG_CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'LAK', 'THB'] as const;

const orgReason = z.string().trim().min(3).max(500);

/** Username and/or email — at least one is how the person will sign in. */
const hasSignInId = (d: { email?: string | null; username?: string | null }) =>
  !!d.email || !!d.username;
const SIGN_IN_ID_REQUIRED = { message: 'Enter a username or an email', path: ['username'] };

/**
 * The owner account for a staff-created org (also reused when adding a member). Two
 * credential paths, chosen per org:
 *  - `invite` (default): no password here; the owner sets their own via the existing
 *    accept-invite token flow. Nothing secret ever passes through staff. Emailed when they
 *    have an email; the link is always returned to hand over directly.
 *  - `password`: staff set an initial password to read out over the phone, for customers
 *    whose email is unreliable. Only valid for a brand-new account — an existing account's
 *    password is never overwritten (the service enforces this; here we just require the
 *    field to be present when the mode is chosen). `must_change_password` (default true)
 *    makes them replace it at first sign-in.
 *
 * Identity: a username, an email, or both. The decision table for an email that already
 * has an account is `users/account-provisioning.ts`, shared with the portal.
 */
const ownerAccountSchema = z
  .object({
    email: zOptionalEmail(),
    username: zOptionalUsername(),
    name: z.string().trim().max(120).optional(),
    credential: z.enum(['invite', 'password']).default('invite'),
    password: staffPassword.optional(),
    must_change_password: z.boolean().optional(),
  })
  .refine(hasSignInId, SIGN_IN_ID_REQUIRED)
  .refine((d) => d.credential !== 'password' || !!d.password, {
    message: 'password is required when credential is "password"',
    path: ['password'],
  });


export const createOrgSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().min(1).max(60).optional(),
  // LAK/lo-LA/Asia-Vientiane, not USD/en-US/UTC — nearly every org staff provision here is
  // Lao-market; the old US-centric defaults meant staff had to fix all three fields every time.
  currency_code: z.enum(ORG_CURRENCIES).default('LAK'),
  locale: z.string().max(10).default('lo-LA'),
  timezone: z.string().max(60).default('Asia/Vientiane'),
  vat_rate_bps: z.number().int().min(0).max(10_000).optional(),
  prices_include_vat: z.boolean().optional(),
  vat_id: z.string().trim().max(80).optional(),
  owner: ownerAccountSchema,
});

export const updateOrgSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    logo_url: z.string().max(2048).nullable().optional(),
    brand_color: z.string().max(32).nullable().optional(),
    timezone: z.string().max(60).optional(),
    locale: z.string().max(10).optional(),
    currency_code: z.enum(ORG_CURRENCIES).optional(),
    vat_rate_bps: z.number().int().min(0).max(10_000).optional(),
    prices_include_vat: z.boolean().optional(),
    billing_email: z.email().max(255).nullable().optional(),
    business_legal_name: z.string().max(200).nullable().optional(),
    vat_id: z.string().max(80).nullable().optional(),
    support_tier: z.string().max(80).nullable().optional(),
    reason: orgReason.optional(),
  })
  .refine(
    (d) => Object.keys(d).some((k) => k !== 'reason' && d[k as keyof typeof d] !== undefined),
    {
      message: 'At least one field must be provided',
    },
  );

/** Move an org between ACTIVE and SUSPENDED. ARCHIVE is its own endpoint (it schedules a purge). */
export const orgStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'SUSPENDED']),
  reason: orgReason,
});

/** Archive (soft-delete + schedule purge) and restore both demand a reason. */
export const orgArchiveSchema = z.object({ reason: orgReason });
export const orgRestoreSchema = z.object({ reason: orgReason });

export const slugAvailableQuery = z.object({ slug: z.string().trim().min(1).max(60) });

/**
 * Staff org listing, filtered by the org's OrganizationStatus (`access_status` — can they get
 * in). Likewise `skip`/`take` alias `offset`/`limit` through the envelope migration; the
 * transform collapses the aliases so the service sees one clean shape.
 */
export const listOrgsQuery = z
  .object({
    search: z.string().trim().min(1).optional(),
    access_status: z.enum(['ACTIVE', 'SUSPENDED', 'ARCHIVED']).optional(),
    limit: z.coerce.number().int().min(1).max(200).optional(),
    offset: z.coerce.number().int().min(0).optional(),
    skip: z.coerce.number().int().min(0).optional(),
    take: z.coerce.number().int().min(1).max(200).optional(),
  })
  .transform((q) => ({
    search: q.search,
    access_status: q.access_status,
    limit: q.limit ?? q.take ?? 50,
    offset: q.offset ?? q.skip ?? 0,
  }));


// ── Member management (per-org, staff-scoped) ─────────────────────────────────

export const memberIdParam = z.object({ id: zId(), memberId: zId() });

export const listMembersQuery = z.object({
  search: z.string().trim().min(1).max(120).optional(),
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED', 'PENDING']).optional(),
  role_id: zIdOptional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export const createMemberSchema = z
  .object({
    email: zOptionalEmail(),
    username: zOptionalUsername(),
    name: z.string().trim().max(120).optional(),
    credential: z.enum(['invite', 'password']).default('invite'),
    password: staffPassword.optional(),
    must_change_password: z.boolean().optional(),
    role_id: zId(),
    staff_title: z.string().max(120).nullable().optional(),
  })
  .refine(hasSignInId, SIGN_IN_ID_REQUIRED)
  .refine((d) => d.credential !== 'password' || !!d.password, {
    message: 'password is required when credential is "password"',
    path: ['password'],
  });

export const updateMemberSchema = z
  .object({
    name: z.string().trim().max(120).nullable().optional(),
    phone: z.string().max(40).nullable().optional(),
    role_id: zIdOptional(),
    staff_title: z.string().max(120).nullable().optional(),
  })
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'At least one field must be provided',
  });

/**
 * GET /platform/users/username-available — the create forms' live check. A raw string on
 * purpose: an invalid or reserved value is an answer (`reason`), not a 422.
 */
export const usernameAvailableQuery = z.object({
  username: z.string().trim().min(1).max(64),
});

/** ACTIVE/INACTIVE/SUSPENDED — the org-scoped member state. PENDING is derived, never set. */
export const memberStatusSchema = z.object({
  status: z.enum(['ACTIVE', 'INACTIVE', 'SUSPENDED']),
  reason: orgReason,
});

// ── Inferred types ────────────────────────────────────────────────────────────

export type CreateOrgInput = z.infer<typeof createOrgSchema>;
export type UpdateOrgInput = z.infer<typeof updateOrgSchema>;
export type OrgStatusInput = z.infer<typeof orgStatusSchema>;
export type OrgArchiveInput = z.infer<typeof orgArchiveSchema>;
export type OrgRestoreInput = z.infer<typeof orgRestoreSchema>;
export type SlugAvailableQuery = z.infer<typeof slugAvailableQuery>;
export type ListMembersQuery = z.infer<typeof listMembersQuery>;
export type CreateMemberInput = z.infer<typeof createMemberSchema>;
export type UsernameAvailableQuery = z.infer<typeof usernameAvailableQuery>;
export type UpdateMemberInput = z.infer<typeof updateMemberSchema>;
export type MemberStatusInput = z.infer<typeof memberStatusSchema>;

export type ListOrgsQuery = z.infer<typeof listOrgsQuery>;
export type InviteStaffInput = z.infer<typeof inviteStaffSchema>;

// ── Email testing ─────────────────────────────────────────────────────────────
// The console's template-preview tool. See `email-tests.service.ts` for why URLs are
// minted server-side and why the provider is not selectable.

/**
 * The templates the test tool can render — the four that route through `mail.service`, plus
 * a freely composed message.
 *
 * Declared here rather than in the service so the zod enum is the single source and the
 * service can import the narrowed type without a runtime cycle.
 */
export const EMAIL_TEST_TEMPLATE_IDS = [
  'invite',
  'password-reset',
  'email-change-verify',
  'email-changed-notice',
  /**
   * Not a product template — a message the staffer composes. It answers what the fixed
   * four cannot: does this SMTP account reach Gmail, does our chrome survive this client,
   * does anything arrive at all. Because its body IS caller content, it is the one
   * template whose RECIPIENTS are restricted; see `assertTestRecipients`.
   */
  'custom',
] as const;

export const previewableTemplateIdSchema = z.enum(EMAIL_TEST_TEMPLATE_IDS);
export type PreviewableTemplateId = z.infer<typeof previewableTemplateIdSchema>;

/**
 * Every variable any of the four templates accepts, in one flat object. Flat rather than
 * a discriminated union because the field sets are disjoint and every one is optional —
 * the service supplies the same defaults the catalogue advertises.
 *
 * `.strict()` matters: a mistyped `organisation_name` should be a 400 the caller can see,
 * not a silently ignored key that renders the default and looks like a template bug.
 *
 * Note what is absent — `invite_url`, `reset_url`, `verify_url`, `expires_at`. Links and
 * expiries are derived server-side; accepting them would turn a staff-gated endpoint into
 * a way to send an arbitrary link from our own sending domain.
 */
export const emailTestVarsSchema = z
  .object({
    organization_name: z.string().trim().min(1).max(200).optional(),
    invited_by_name: z.string().trim().max(200).nullish(),
    is_owner: z.boolean().optional(),
    /** Drives the rendered expiry line only; nothing is granted, so nothing expires. */
    expires_in_hours: z.number().int().min(1).max(720).optional(),
    new_email: z.email().max(320).optional(),
    /** IANA zone for the expiry line. `formatExpiry` already falls back on a bad one. */
    time_zone: z.string().trim().max(64).nullish(),

    // ── `custom` only ────────────────────────────────────────────────────────────────
    //
    // The composed message. Note what is NOT being relaxed: the four *Url keys above are
    // still absent and `.strict()` still rejects them. `custom` needs no exception because
    // it carries no minted link of ours to protect — it has no link at all unless the
    // staffer types one, and who they may type one AT is what `assertTestRecipients`
    // controls.
    subject: z.string().trim().min(1).max(200).optional(),
    body: z.string().max(100_000).optional(),
    wrap: z.boolean().optional(),
    body_is_html: z.boolean().optional(),
  })
  .strict();
export type EmailTestVars = z.infer<typeof emailTestVarsSchema>;

export const emailTestPreviewSchema = z.object({
  template_id: previewableTemplateIdSchema,
  locale: z.enum(MAIL_LOCALES),
  vars: emailTestVarsSchema.default({}),
});
export type EmailTestPreviewInput = z.infer<typeof emailTestPreviewSchema>;

/**
 * Capped at 5 recipients. A test send is aimed at one inbox, occasionally a couple; a
 * higher ceiling only makes this useful for something it should not be used for.
 */
export const emailTestSendSchema = emailTestPreviewSchema.extend({
  to: z.array(z.email()).min(1).max(5),
});
export type EmailTestSendInput = z.infer<typeof emailTestSendSchema>;

// ── Notification settings (SMTP + WhatsApp) ────────────────────────────────────────────

/**
 * The email transport block.
 *
 * Every field is nullable because clearing one is how a value is handed back to the
 * worker's `.env` — the fallback is the feature, not a gap. Only `enabled` is required,
 * and turning it off makes the whole block inert without anyone having to blank six inputs
 * to roll a bad SMTP account back.
 */
export const notifyEmailConfigSchema = z
  .object({
    enabled: z.boolean(),
    /** `console` logs and delivers nothing — the worker ships no other drivers. */
    provider: z.enum(['smtp', 'console']).nullish(),
    smtp_host: z.string().trim().max(255).nullish(),
    smtp_port: z.number().int().min(1).max(65535).nullish(),
    smtp_secure: z.boolean().nullish(),
    smtp_user: z.string().trim().max(255).nullish(),
    /**
     * THREE STATES, and the distinction is load-bearing:
     *   omitted / ''  → keep whatever is stored (edit the port without re-typing a 16-char
     *                   app password nobody has to hand)
     *   null          → clear it
     *   a string      → replace it
     * Never returned by any read — `smtp_password_set` is.
     */
    smtp_password: z.string().max(512).nullish(),
    smtp_from: z.string().trim().max(320).nullish(),
    mail_reply_to: z.string().trim().max(320).nullish(),
    email_brand_name: z.string().trim().max(120).nullish(),
    /**
     * Domains a COMPOSED test email may be addressed to, beyond platform staff themselves.
     *
     * Stored rather than hardcoded because the answer is deployment-specific: the domain
     * you own and want to check deliverability against is not the same one everywhere. An
     * empty list is the strict default — staff addresses only.
     *
     * Bare domains, no `@`, matched case-insensitively on the address's suffix.
     */
    test_recipient_domains: z
      .array(
        z
          .string()
          .trim()
          .toLowerCase()
          .min(3)
          .max(253)
          .regex(
            /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
            'Enter a bare domain such as example.org — no @, no scheme, no path.',
          ),
      )
      .max(20)
      .nullish(),
  })
  .strict();
export type NotifyEmailConfigInput = z.infer<typeof notifyEmailConfigSchema>;

/**
 * `POST /platform/notify/email/test` — a real send through the real queue.
 *
 * One recipient, not the five `emailTestSendSchema` allows: this sits beside the SMTP
 * form and answers "did that account just deliver to me", which is a question about one
 * inbox. The composer is where a staffer goes to send to several.
 */
export const emailNotifyTestSchema = z
  .object({
    to: z.email().max(320),
    locale: z.enum(MAIL_LOCALES).optional(),
  })
  .strict();
export type EmailNotifyTestInput = z.infer<typeof emailNotifyTestSchema>;

export const notifyWhatsappConfigSchema = z
  .object({
    enabled: z.boolean(),
    provider: z.enum(['open-wa', 'console']).nullish(),
    /**
     * Names the browser profile on disk. Changing it points the worker at a DIFFERENT
     * profile, so it takes an explicit session restart and a fresh QR — not a hot reload.
     */
    session_id: z
      .string()
      .trim()
      .max(64)
      .regex(/^[a-zA-Z0-9._-]*$/, 'Session id may only contain letters, digits, . _ and -')
      .nullish(),
  })
  .strict();
export type NotifyWhatsappConfigInput = z.infer<typeof notifyWhatsappConfigSchema>;

/**
 * A JID or a phone number — normalized server-side by `normalizeJid`.
 *
 * Deliberately loose here and strict there: the same value arrives from a group picker
 * (`120363…@g.us`), from the `/groupid` bot command, and from somebody typing
 * `+856 20 1234 5678`. One normalizer that has seen all three beats three half-rules split
 * across a schema and a service.
 */
const whatsappRecipientSchema = z.string().trim().min(5).max(64);

export const whatsappDestinationSchema = z
  .object({
    /** Lowercase kebab: producers name it in code, so it has to be typo-resistant. */
    key: z
      .string()
      .trim()
      .min(2)
      .max(64)
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Use lowercase words joined by hyphens, e.g. system-alerts'),
    label: z.string().trim().min(1).max(120),
    jid: whatsappRecipientSchema,
    enabled: z.boolean().optional(),
    note: z.string().trim().max(500).nullish(),
  })
  .strict();
export type WhatsappDestinationInput = z.infer<typeof whatsappDestinationSchema>;

/**
 * `key` is deliberately not patchable. It is the address a producer holds in code, so
 * renaming one silently stops a notification rather than moving it — delete and re-add is
 * the honest way to make that change.
 */
export const whatsappDestinationPatchSchema = whatsappDestinationSchema
  .omit({ key: true })
  .partial()
  .strict();
export type WhatsappDestinationPatchInput = z.infer<typeof whatsappDestinationPatchSchema>;

/**
 * Exactly one of `destination_key` or `to`. A test that accepted both would silently
 * privilege one, and the whole point of the screen is to prove which chat a key resolves to.
 */
export const whatsappTestSchema = z
  .object({
    destination_key: z.string().trim().min(2).max(64).optional(),
    to: whatsappRecipientSchema.optional(),
    text: z.string().trim().min(1).max(1000),
  })
  .strict()
  .refine((value) => Boolean(value.destination_key) !== Boolean(value.to), {
    message: 'Provide either destination_key or to, not both',
    path: ['destination_key'],
  });
export type WhatsappTestInput = z.infer<typeof whatsappTestSchema>;

export const whatsappDestinationParam = z.object({ id: zId() });
