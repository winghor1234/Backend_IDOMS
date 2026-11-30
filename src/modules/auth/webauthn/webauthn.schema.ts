import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';

/**
 * Request schemas for biometric (WebAuthn) sign-in.
 *
 * The ceremony payloads are validated at the ENVELOPE only — enough that
 * `@simplewebauthn/server` is handed a structurally sound object instead of throwing on
 * a malformed body, and no further. The fields inside are base64url blobs whose meaning
 * is decided by a signature check, not by a shape check, so a stricter schema here would
 * only be a second place to break when the spec grows a field. `.loose()` is therefore
 * deliberate: unknown keys are forwarded to the library rather than silently stripped.
 */

/** Base64url, as every WebAuthn identifier and blob is transported. */
const b64url = z
  .string()
  .min(1)
  .max(4096)
  .regex(/^[A-Za-z0-9_-]+$/, 'must be base64url');

/**
 * Extension outputs. Required by the library's types and always sent by real browsers —
 * `{}` when no extension was exercised — so it is defaulted rather than optional: a body
 * without it is a client quirk, not a reason to reject a valid ceremony.
 */
const clientExtensionResults = z.looseObject({}).default({});

export const registrationResponseSchema = z.looseObject({
  id: b64url,
  rawId: b64url,
  type: z.literal('public-key'),
  response: z.looseObject({
    clientDataJSON: b64url,
    attestationObject: b64url,
    transports: z.array(z.string().max(32)).max(8).optional(),
  }),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults,
});

export const authenticationResponseSchema = z.looseObject({
  id: b64url,
  rawId: b64url,
  type: z.literal('public-key'),
  response: z.looseObject({
    clientDataJSON: b64url,
    authenticatorData: b64url,
    signature: b64url,
    // Present for a discoverable credential — it is how the authenticator names the user.
    userHandle: b64url.nullish(),
  }),
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).optional(),
  clientExtensionResults,
});

/** No body: the account is the caller's, taken from the bearer token. */
export const webauthnRegisterOptionsSchema = z.object({});

export const webauthnRegisterVerifySchema = z.object({
  response: registrationResponseSchema,
  /** What the list in Security will call this device. Defaulted server-side when absent. */
  device_name: z.string().trim().min(1).max(64).optional(),
});

export const webauthnLoginOptionsSchema = z
  .object({
    /**
     * Optional, and only ever a HINT: when present the server can name this account's
     * credentials in `allowCredentials`, which is what lets a non-discoverable passkey be
     * offered at all. An unknown account returns perfectly normal options with an empty
     * list — this endpoint is unauthenticated, so it must not reveal who has an account.
     *
     * A username or an email. `email` is the legacy name for the same hint (cached PWA
     * bundles still send it). Both absent is NORMAL — the SPAs post `{}` when the sign-in
     * box is empty, for a discoverable-passkey tap — so there is deliberately no "one of"
     * refine here, unlike `loginSchema`.
     */
    identifier: z.string().trim().min(1).max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
  })
  .transform(({ identifier, email }) => ({ identifier: identifier ?? email }));

export const webauthnLoginVerifySchema = z.object({
  response: authenticationResponseSchema,
  /** Same three-state semantics as password login — see `loginSchema`. */
  remember_me: z.boolean().optional(),
});

export const webauthnCredentialParamsSchema = z.object({
  id: zId(),
});

/** The validated assertion envelope, before the null/undefined normalization in the service. */
export type WebAuthnAssertion = z.infer<typeof authenticationResponseSchema>;

export type WebAuthnRegisterVerifyInput = z.infer<typeof webauthnRegisterVerifySchema>;
export type WebAuthnLoginOptionsInput = z.infer<typeof webauthnLoginOptionsSchema>;
export type WebAuthnLoginVerifyInput = z.infer<typeof webauthnLoginVerifySchema>;
