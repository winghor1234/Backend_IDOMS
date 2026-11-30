import { z } from 'zod';

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY'] as const;

/** Onboarding: a freshly-registered (org-less) user creates their org and becomes Owner. */
export const createOrganizationSchema = z.object({
  name: z.string().trim().min(1, 'Organization name is required').max(120),
  slug: z.string().trim().min(1).max(60).optional(),
  currency_code: z.enum(CURRENCIES).optional(),
  locale: z.string().max(10).optional(),
  timezone: z.string().max(60).optional(),
});

export type CreateOrganizationInput = z.infer<typeof createOrganizationSchema>;

/**
 * Trim, then treat "" as an explicit clear. Every nullable text column on the org is edited
 * through an <input>, which yields "" and never null — without this, a user who empties
 * "VAT ID" would store an empty string that reads as "set" everywhere downstream.
 */
/**
 * `.optional()` goes LAST, outside the `.transform()`. Reversed, the transform's output type
 * wins and `z.infer` marks the key REQUIRED — every PATCH caller then has to send all four
 * clearable fields, which surfaces only as a baffling TS2741 at the call site, never at the
 * schema. Runtime behaviour is identical either way (`undefined` short-circuits).
 */
const clearableText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullable()
    .transform((v) => (v === '' ? null : v))
    .optional();

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/**
 * A real IANA zone, not merely a non-empty string. The org timezone is the boundary every
 * daily rollup and report is cut on, so a typo here silently shifts a day's numbers into the
 * wrong day rather than failing loudly.
 */
function isIanaZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/**
 * PATCH /api/v1/organizations/me — the org owner edits their own workspace profile.
 *
 * Deliberately NARROWER than the staff `updateOrgSchema` (platform-admin.schema.ts).
 * Absent here, and unwritable by an owner at any price:
 *  - `currency_code` — prices are stored as integer MINOR UNITS in the base currency.
 *    Flipping the code reinterprets every stored amount without moving it (LAK 25000 reads
 *    back as "USD 250.00"), so it is a data migration, not a setting. Staff keep it.
 *  - `slug` — the org's stable @unique handle; a rename must not move it.
 *  - `status` / `status_reason` — the access gate. Only staff suspend or archive.
 *  - `support_tier` — a commercial fact about the contract, not a preference.
 *  - `logo_url` — owned by the multipart /me/logo route and its storage-key lifecycle.
 * The object is non-strict (repo convention), so a client that sends one of these has it
 * silently stripped rather than getting a 422 — the column is never reached either way.
 */
export const updateOrganizationSchema = z
  .object({
    name: z.string().trim().min(1, 'Organization name is required').max(120).optional(),
    business_legal_name: clearableText(200),
    brand_color: z
      .string()
      .trim()
      .max(9)
      .nullable()
      .transform((v) => (v === '' ? null : v))
      .refine((v) => v == null || HEX_COLOR.test(v), {
        message: 'brand_color must be a 6-digit hex colour, e.g. #f54a00',
      })
      // `.optional()` last — see clearableText.
      .optional(),
    timezone: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine(isIanaZone, { message: 'Unknown timezone' })
      .optional(),
    locale: z
      .string()
      .trim()
      .min(2)
      .max(10)
      .regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, 'locale must be a BCP-47 tag, e.g. lo-LA')
      .optional(),
    vat_rate_bps: z.number().int().min(0).max(10_000).optional(),
    prices_include_vat: z.boolean().optional(),
    vat_id: clearableText(80),
    billing_email: z
      .string()
      .trim()
      .max(255)
      .nullable()
      .transform((v) => (v === '' ? null : v))
      .refine((v) => v == null || z.email().safeParse(v).success, {
        message: 'billing_email must be a valid email address',
      })
      // `.optional()` last — see clearableText.
      .optional(),
  })
  // NOT `Object.keys(d).length > 0` (the currencies idiom): the `.transform()`s above make
  // zod materialise absent keys as `undefined`, so the key count never drops to zero and
  // such a guard would never fire. Count DEFINED values instead.
  .refine((d) => Object.values(d).some((v) => v !== undefined), {
    message: 'At least one field must be provided',
  });

export type UpdateOrganizationInput = z.infer<typeof updateOrganizationSchema>;
