import type { Express } from 'express';
import swaggerUi from 'swagger-ui-express';
import { OpenAPIRegistry, OpenApiGeneratorV3, extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';
import { z } from 'zod';
import { zId } from '@/common/validation/id-schema';
import { env } from '@/config/env';
import { API_PREFIX } from '@/config/constants';
import { logger } from '@/config/logger';
import { loginSchema, refreshSchema, registerSchema } from '@/modules/auth/auth.schema';
import {
  webauthnCredentialParamsSchema,
  webauthnLoginOptionsSchema,
  webauthnLoginVerifySchema,
  webauthnRegisterOptionsSchema,
  webauthnRegisterVerifySchema,
} from '@/modules/auth/webauthn/webauthn.schema';
import {
  changePasswordSchema,
  changeUsernameSchema,
  emailChangeRequestSchema,
  emailChangeVerifySchema,
  listSessionsQuery,
  meIdParam,
  removeEmailSchema,
  updatePreferencesSchema,
  updateProfileSchema,
} from '@/modules/me/me.schema';

extendZodWithOpenApi(z);

/**
 * OpenAPI is derived from the same Zod request schemas the routes validate against
 * — one source of truth. This documents the auth surface + /me as a representative
 * sample; extend `registry.registerPath(...)` per module as you add features.
 */
function buildDocument() {
  const registry = new OpenAPIRegistry();
  registry.registerComponent('securitySchemes', 'bearerAuth', {
    type: 'http',
    scheme: 'bearer',
    bearerFormat: 'JWT',
  });

  /**
   * The wire error body, exactly as `errorHandler` emits it. `detail` is a string for
   * most errors and a FastAPI-style issue array (`{loc, msg, type}[]`) for a 422;
   * `meta` is present only for the allowlisted codes in `DETAIL_BEARING`.
   */
  const errorShape = z
    .object({
      detail: z.unknown().openapi({
        description:
          'Human-readable message, or an array of `{loc, msg, type}` validation issues on a 422.',
      }),
      code: z.string().openapi({ example: 'not_found' }),
      meta: z
        .record(z.string(), z.unknown())
        .optional()
        .openapi({
          description:
            'Extra machine-readable context. Emitted only for the codes that carry it — too_many_requests, limit_exceeded, conflict_with_trashed, language_in_use, mail_rejected, identity_conflict, credentials_not_managed.',
        }),
    })
    .openapi('Error');
  const tokenPair = z.object({
    access_token: z.string(),
    refresh_token: z.string(),
    token_type: z.literal('bearer'),
    expires_in: z.number(),
  });

  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/register`,
    tags: ['auth'],
    summary: 'Register a new user',
    request: { body: json(registerSchema) },
    responses: {
      201: { description: 'Created', ...json(tokenPair.extend({ user_id: zId(), email: z.string() })) },
      409: { description: 'Email already in use', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/login`,
    tags: ['auth'],
    summary: 'Login with a username or email + password',
    description:
      'Send the sign-in ID as `identifier` — a username, or an email (anything containing "@"). The legacy `email` field is still accepted for older clients; `identifier` wins when both are present.',
    request: { body: json(loginSchema) },
    responses: {
      200: { description: 'Token pair (+ httpOnly refresh cookie)', ...json(tokenPair) },
      401: { description: 'Invalid credentials', ...json(errorShape) },
    },
  });

  // ── Biometric sign-in (WebAuthn) ─────────────────────────────────────────────
  // The ceremony payloads are pass-through blobs from the browser's credential API, so they
  // are documented as free-form objects rather than restated field by field here — the
  // authoritative shapes are `PublicKeyCredentialCreationOptionsJSON` and friends.
  const webauthnCeremony = z.record(z.string(), z.unknown());
  const webauthnCredential = z.object({
    id: z.string(),
    device_name: z.string(),
    transports: z.array(z.string()),
    backed_up: z.boolean(),
    created_at: z.string(),
    last_used_at: z.string().nullable(),
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/webauthn/register/options`,
    tags: ['auth'],
    summary: 'Begin enrolling a passkey for the signed-in user',
    security: [{ bearerAuth: [] }],
    request: { body: json(webauthnRegisterOptionsSchema) },
    responses: {
      200: { description: 'PublicKeyCredentialCreationOptionsJSON', ...json(webauthnCeremony) },
      401: { description: 'Unauthenticated', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/webauthn/register/verify`,
    tags: ['auth'],
    summary: 'Complete passkey enrolment',
    security: [{ bearerAuth: [] }],
    request: { body: json(webauthnRegisterVerifySchema) },
    responses: {
      201: { description: 'The registered device', ...json(webauthnCredential) },
      400: { description: 'Challenge expired or already used', ...json(errorShape) },
      401: { description: 'Attestation did not verify', ...json(errorShape) },
      409: { description: 'This device is already enrolled', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/webauthn/login/options`,
    tags: ['auth'],
    summary: 'Begin a biometric sign-in',
    description:
      'Public. `identifier` (a username or an email; legacy name `email`) is only a hint used to populate allowCredentials; an unknown account returns ordinary options with an empty list rather than an error, so this cannot be used to enumerate accounts. An empty body is normal: a discoverable passkey needs no hint.',
    request: { body: json(webauthnLoginOptionsSchema) },
    responses: { 200: { description: 'PublicKeyCredentialRequestOptionsJSON', ...json(webauthnCeremony) } },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/webauthn/login/verify`,
    tags: ['auth'],
    summary: 'Complete a biometric sign-in',
    description: 'Issues the same session and token pair as POST /auth/login, recorded as login_method=WEBAUTHN.',
    request: { body: json(webauthnLoginVerifySchema) },
    responses: {
      200: { description: 'Token pair (+ httpOnly refresh cookie)', ...json(tokenPair) },
      400: { description: 'Challenge expired or already used', ...json(errorShape) },
      401: { description: 'Assertion did not verify, or the counter regressed', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'get',
    path: `${API_PREFIX}/auth/webauthn/credentials`,
    tags: ['auth'],
    summary: "The signed-in user's registered devices",
    security: [{ bearerAuth: [] }],
    responses: {
      200: { description: 'Device list', ...json(z.object({ items: z.array(webauthnCredential) })) },
      401: { description: 'Unauthenticated', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: `${API_PREFIX}/auth/webauthn/credentials/{id}`,
    tags: ['auth'],
    summary: 'Remove one registered device',
    security: [{ bearerAuth: [] }],
    request: { params: webauthnCredentialParamsSchema },
    responses: {
      200: { description: 'Removed', ...json(z.object({ ok: z.boolean() })) },
      404: { description: 'No such device for this user', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/auth/refresh`,
    tags: ['auth'],
    summary: 'Exchange a refresh token (cookie or body) for a new access token',
    request: { body: json(refreshSchema) },
    responses: {
      200: {
        description: 'New access token',
        ...json(z.object({ access_token: z.string(), token_type: z.literal('bearer'), expires_in: z.number() })),
      },
    },
  });

  registry.registerPath({
    method: 'get',
    path: `${API_PREFIX}/me`,
    tags: ['me'],
    summary: 'Bootstrap: current user, org, permissions, branches, entitlements',
    security: [{ bearerAuth: [] }],
    responses: { 200: { description: 'Me payload' }, 401: { description: 'Unauthenticated', ...json(errorShape) } },
  });

  // ── /me writes — every self-service mutation, keyed to req.auth.userId ────────
  const authed = [{ bearerAuth: [] }];
  const unauthed = { description: 'Unauthenticated', ...json(errorShape) };
  const revokedSessions = z.object({ revoked_sessions: z.number() });

  registry.registerPath({
    method: 'patch',
    path: `${API_PREFIX}/me/profile`,
    tags: ['me'],
    summary: 'Update your own name / bio / phone',
    security: authed,
    request: { body: json(updateProfileSchema) },
    responses: {
      200: { description: 'Updated user' },
      401: unauthed,
      422: { description: 'Validation error', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/avatar`,
    tags: ['me'],
    summary: 'Upload your avatar (multipart field "file"; any UPLOAD_ALLOWED_MIME image)',
    security: authed,
    request: { body: { content: { 'multipart/form-data': { schema: z.object({ file: z.any() }) } } } },
    responses: {
      200: { description: 'Updated user' },
      400: { description: 'Missing / unsupported file', ...json(errorShape) },
      401: unauthed,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: `${API_PREFIX}/me/avatar`,
    tags: ['me'],
    summary: 'Remove your avatar',
    security: authed,
    responses: { 200: { description: 'Updated user' }, 401: unauthed },
  });

  registry.registerPath({
    method: 'patch',
    path: `${API_PREFIX}/me/preferences`,
    tags: ['me'],
    summary: 'Partially update your preferences (theme, locale, regional, landing…)',
    security: authed,
    request: { body: json(updatePreferencesSchema) },
    responses: {
      200: { description: 'The full preferences object' },
      401: unauthed,
      422: { description: 'Validation error', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/change-password`,
    tags: ['me'],
    summary: 'Rotate your password (re-verifies current; rate-limited)',
    security: authed,
    request: { body: json(changePasswordSchema) },
    responses: {
      200: { description: 'Password changed', ...json(revokedSessions) },
      401: { description: 'Current password incorrect / unauthenticated', ...json(errorShape) },
      429: { description: 'Too many attempts', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'put',
    path: `${API_PREFIX}/me/username`,
    tags: ['me'],
    summary: 'Set, change or remove your username (re-verifies current password)',
    description: 'Removing it (`null` / `""`) needs an email on file — a person always keeps one way to sign in.',
    security: authed,
    request: { body: json(changeUsernameSchema) },
    responses: {
      200: { description: 'The updated account' },
      400: { description: 'Would leave no way to sign in', ...json(errorShape) },
      401: { description: 'Current password incorrect / unauthenticated', ...json(errorShape) },
      409: { description: 'Username taken (`code: identity_conflict`)', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/email/remove`,
    tags: ['me'],
    summary: 'Remove your email (needs a username; self-service password reset stops working)',
    security: authed,
    request: { body: json(removeEmailSchema) },
    responses: {
      200: { description: 'The updated account' },
      400: { description: 'No email, or no username to sign in with instead', ...json(errorShape) },
      401: { description: 'Current password incorrect / unauthenticated', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/email-change`,
    tags: ['me'],
    summary: 'Stage a change of your email address (verification mailed to the new inbox)',
    security: authed,
    request: { body: json(emailChangeRequestSchema) },
    responses: {
      202: { description: 'Change staged; not yet effective', ...json(z.object({ status: z.literal('pending') })) },
      401: { description: 'Current password incorrect / unauthenticated', ...json(errorShape) },
      409: { description: 'Address already in use', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/email-change/verify`,
    tags: ['me'],
    summary: 'Complete a staged email change (PUBLIC — the token is the credential)',
    request: { body: json(emailChangeVerifySchema) },
    responses: {
      200: { description: 'Email moved', ...json(z.object({ email: z.string() })) },
      400: { description: 'Invalid / expired / used token', ...json(errorShape) },
      409: { description: 'Address claimed since staging', ...json(errorShape) },
    },
  });

  registry.registerPath({
    method: 'delete',
    path: `${API_PREFIX}/me/email-change`,
    tags: ['me'],
    summary: 'Cancel a staged email change',
    security: authed,
    responses: { 204: { description: 'Cancelled' }, 401: unauthed },
  });

  registry.registerPath({
    method: 'get',
    path: `${API_PREFIX}/me/security/sessions`,
    tags: ['me'],
    summary: 'Your signed-in devices, with device / network / client detail',
    description:
      'status=active (default) lists live sessions; status=all is the sign-in history and ' +
      'includes revoked and expired ones. Each item carries a parsed device (browser, OS, ' +
      'model), the network it signed in from (IP, class, geo when the edge resolved it) and ' +
      'the self-reported client app. The caller own session sorts first and is flagged is_current.',
    security: authed,
    request: { query: listSessionsQuery },
    responses: { 200: { description: 'Session list envelope' }, 401: unauthed },
  });

  registry.registerPath({
    method: 'get',
    path: `${API_PREFIX}/me/security/sessions/{id}`,
    tags: ['me'],
    summary: 'One session in full (details view)',
    security: authed,
    request: { params: meIdParam },
    responses: { 200: { description: 'Session' }, 401: unauthed, 404: { description: 'Not yours / unknown' } },
  });

  registry.registerPath({
    method: 'delete',
    path: `${API_PREFIX}/me/security/sessions/{id}`,
    tags: ['me'],
    summary: 'Sign out one of your other devices',
    description: 'Refuses the CURRENT session with 400 — ending that one is what log out is for.',
    security: authed,
    request: { params: meIdParam },
    responses: {
      204: { description: 'Signed out' },
      400: { description: 'That is the session you are using', ...json(errorShape) },
      401: unauthed,
      404: { description: 'Not yours / unknown' },
    },
  });

  registry.registerPath({
    method: 'post',
    path: `${API_PREFIX}/me/security/sessions/revoke-others`,
    tags: ['me'],
    summary: 'Revoke every session but the current one',
    security: authed,
    responses: { 200: { description: 'Revoked count', ...json(revokedSessions) }, 401: unauthed },
  });

  const generator = new OpenApiGeneratorV3(registry.definitions);
  return generator.generateDocument({
    openapi: '3.0.0',
    info: {
      title: env.APP_NAME,
      version: env.APP_VERSION,
      description: [
        'NAFRI Admin Platform-core API.',
        '',
        '**Response envelopes.** Two conventions live in this API:',
        '- Most modules return **raw payloads** with no envelope; list endpoints return',
        '  `{ items, total, limit, offset }`.',
        '- A few modules (customers, departments, trash, translations, audit, usage, system',
        '  activity and the user import endpoints) return `{ success, message, data }`, with',
        '  paginated `data` carrying `{ items, pagination }`. This is a deliberate contract',
        '  kept for the frontends built against it — do not assume it applies elsewhere.',
        '',
        '**Errors** are uniform across both: `{ detail, code }`, plus `meta` for the',
        'codes that carry extra context. A 422 returns `detail` as an array of',
        '`{ loc, msg, type }` issues.',
        '',
        `**Coverage.** Paths below document the auth surface and /me. See \`GET ${API_PREFIX}\` for the full catalog of mounted routers.`,
      ].join('\n'),
    },
    servers: [{ url: '/' }],
    tags: [
      { name: 'auth', description: 'Register, log in, refresh, log out, reset a password.' },
      {
        name: 'me',
        description:
          'The signed-in account: profile, permissions, branches, policies, entitlements.',
      },
    ],
  });
}

/** Mount Swagger UI at /docs. Never crashes boot — a doc-gen error just skips docs. */
export function setupSwagger(app: Express): void {
  if (!env.docsEnabled) {
    logger.info('API docs disabled (set ENABLE_DOCS=true to enable)');
    return;
  }
  try {
    const document = buildDocument();
    app.get('/openapi.json', (_req, res) => res.json(document));
    app.use('/docs', swaggerUi.serve, swaggerUi.setup(document, { customSiteTitle: `${env.APP_NAME} — API docs` }));
    logger.info('API docs mounted at /docs');
  } catch (err) {
    logger.warn({ err }, 'Failed to build OpenAPI document; /docs disabled');
  }
}
