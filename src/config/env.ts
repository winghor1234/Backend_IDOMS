import { config } from 'dotenv';
import { z } from 'zod';
// The LEAF module, not the `@/common/locale` barrel. The barrel re-exports
// `base-locale`, which imports the logger and Prisma — and the logger imports THIS
// file. Reaching for the barrel here is a boot-time cycle: `Cannot access 'env'
// before initialization`, thrown from pino's config, long before any route runs.
import { CONTENT_LOCALES, PLATFORM_DEFAULT_LOCALE } from '@/common/locale/locales';

// dotenv 17 prints an env-injection banner by default; keep boot/test output clean.
config({ quiet: true });

/**
 * 12-factor config. The ENTIRE surface of `process.env` this app cares about is
 * declared, coerced and validated here — once, at boot. Nothing else in the
 * codebase reads `process.env` directly. A misconfigured deploy fails fast with a
 * readable message instead of exploding at the first request.
 */

/** Accept "1|true|yes|on" (case-insensitive) as true; everything else false. */
const zBool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v == null ? def : ['1', 'true', 'yes', 'on'].includes(v.toLowerCase())));

/** Accept a JSON array (`["a","b"]`) OR a comma-separated list (`a,b`). */
const zStringList = (def: string[]) =>
  z
    .string()
    .optional()
    .transform((v, ctx) => {
      if (v == null || v.trim() === '') return def;
      const raw = v.trim();
      if (raw.startsWith('[')) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.map(String);
        } catch {
          ctx.addIssue({ code: 'custom', message: 'must be a JSON array or comma-separated list' });
          return z.NEVER;
        }
      }
      return raw
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    });

const schema = z
  .object({
    // App
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(8080),
    APP_NAME: z.string().default('NAFRI API'),
    APP_VERSION: z.string().default('0.1.0'),
    LOG_LEVEL: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .default('info'),
    /**
     * How realtime events reach OTHER replicas.
     *
     * `postgres` uses LISTEN/NOTIFY over the existing database — required for correctness at
     * more than one replica, where an in-process emitter delivers an event to roughly half
     * the connected clients. `memory` restores the single-process behaviour, and is only
     * right for a single-instance deploy or when debugging the broker itself.
     */
    REALTIME_BROKER: z.enum(['postgres', 'memory']).default('postgres'),
    ENABLE_DOCS: zBool(false),

    // Auth / JWT
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ALGORITHM: z.literal('HS256').default('HS256'),
    ACCESS_TOKEN_EXPIRE_MINUTES: z.coerce.number().int().positive().default(15),
    REFRESH_TOKEN_EXPIRE_DAYS: z.coerce.number().int().positive().default(7),
    // Sliding-window cap: a session's `expires_at` moves forward on every refresh (see
    // `touchSessionActivity`), so without an absolute ceiling a device that's never
    // signed out of would stay valid forever. This bounds that — independent of how
    // recently it was used — to `created_at + SESSION_ABSOLUTE_MAX_DAYS`.
    SESSION_ABSOLUTE_MAX_DAYS: z.coerce.number().int().positive().default(30),
    /**
     * The two lifetimes the "Keep me signed in" control chooses between.
     *
     * A login that sends NO `remember_me` at all (an older client, cached before the
     * checkbox shipped) keeps using REFRESH_TOKEN_EXPIRE_DAYS above — that is what makes
     * "absent" a third state rather than a synonym for false, and what stops a deploy from
     * silently shortening every existing client's session.
     *
     * REMEMBER_ME_EXPIRE_DAYS should stay <= SESSION_ABSOLUTE_MAX_DAYS; if it doesn't, the
     * absolute cap yields to it (see `touchSessionActivity`) rather than truncating a window
     * the user was explicitly promised.
     */
    REMEMBER_ME_EXPIRE_DAYS: z.coerce.number().int().positive().default(30),
    SHORT_SESSION_EXPIRE_HOURS: z.coerce.number().int().positive().default(12),
    RESET_TOKEN_EXPIRE_HOURS: z.coerce.number().int().positive().default(12),
    REFRESH_COOKIE_NAME: z.string().default('refresh_token'),
    REFRESH_COOKIE_PATH: z.string().default('/api/v1/auth'),
    COOKIE_DOMAIN: z.string().optional(),

    // CORS
    // Local dev ports 3100–3112 are pre-reserved so a new app slots in without an .env edit:
    // 3100 portal · 3104 admin-platform · 3106–3112 the `*-verify` configs in .claude/launch.json.
    // In production the apex + www are served from the same list, which are already here.
    ALLOWED_ORIGINS: zStringList([
      'http://localhost:3100',
      'http://localhost:3101',
      'http://localhost:3102',
      'http://localhost:3103',
      'http://localhost:3104',
      'http://localhost:3105',
      'http://localhost:3106',
      'http://localhost:3107',
      'http://localhost:3108',
      'http://localhost:3109',
      'http://localhost:3110',
      'http://localhost:3111',
      'http://localhost:3112',
      'http://localhost:5173',
      'http://localhost:8080',
      'https://hankha.la',
      'https://www.hankha.la',
      'https://manage.hankha.la',
      'https://vendor.hankha.la',
      'https://admin.hankha.la',
      'https://api.hankha.la',
      'https://pos.hankha.la',
    ]),

    // Database
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),

    /**
     * Redis, used by exactly one thing: the notify queue below.
     *
     * Empty (the default) leaves that layer inert — no connection is opened and nothing is
     * enqueued. Local dev and the test suite therefore need no Redis at all.
     */
    REDIS_URL: z.string().default(''),

    /**
     * Publish transactional email and WhatsApp to the notify queue instead of sending inline.
     *
     * Ships OFF: observe first, flip it on once the workers are proven in dev. With it off,
     * `infra/notify` writes nothing and the existing synchronous `infra/mail` path is
     * untouched.
     *
     * When on, it is the ONLY send path. What it buys is that a message survives this process
     * dying: the outbox row
     * commits with the business change, and delivery becomes a separate process's problem
     * with its own retry budget and its own uptime.
     */
    NOTIFY_QUEUE: zBool(false),
    /**
     * base64 of 32 random bytes, shared with the notify workers.
     *
     * Every outbox payload is sealed with it, because a password-reset body contains a live
     * reset URL and `notification_outbox` is kept for 95 days and lands in every backup.
     * Required whenever NOTIFY_QUEUE is on — see the boot guard below; a worker that cannot
     * open a payload dead-letters every message, so this must fail at startup rather than at
     * the first send.
     *
     * Generate with: openssl rand -base64 32
     */
    NOTIFY_PAYLOAD_KEY: z.string().default(''),

    // ── email worker (dist/workers/email.js) ─────────────────────────────────────────
    //
    // Read ONLY by the email worker entrypoint, never by the API process. They live in this
    // schema rather than a second one because both run from the same image and the same
    // `env` module — one place to look, and a typo in a worker variable still fails at the
    // API's boot rather than silently defaulting in a pod nobody is watching.

    /**
     * Port the email worker's probe/metrics/preview server listens on.
     *
     * Unset in k8s, where it falls through to PORT (8080) because the worker is its own pod
     * with its own Service. Set locally to 8081, because there the API is already on 8080 and
     * two processes from the same image would otherwise fight for it.
     */
    EMAIL_WORKER_PORT: z.coerce.number().int().positive().optional(),

    /** Sends in flight per pod on the fast lane. I/O-bound, so this can exceed core count. */
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(8),
    /** Deliberately lower than the fast lane — bulk must never be able to starve it. */
    BULK_CONCURRENCY: z.coerce.number().int().positive().default(4),
    /**
     * BullMQ's limiter is Redis-backed and therefore shared by every replica, so these are
     * slices of the PROVIDER's quota, not per-pod budgets. Adding pods does not raise the
     * ceiling — raising the SES sending quota does.
     */
    FAST_RATE_MAX: z.coerce.number().int().positive().default(10),
    BULK_RATE_MAX: z.coerce.number().int().positive().default(3),
    RATE_DURATION_MS: z.coerce.number().int().positive().default(1_000),
    /** Report SENT/FAILED back on notify-results. Off only for isolated worker testing. */
    NOTIFY_RESULTS: zBool(true),
    /** Consecutive provider-attributable failures before the breaker opens. */
    CIRCUIT_THRESHOLD: z.coerce.number().int().positive().default(5),
    /** First open window. Doubles on each failed probe. */
    CIRCUIT_OPEN_MS: z.coerce.number().int().positive().default(30_000),
    /** Ceiling on that doubling, so a long outage still retries four times an hour. */
    CIRCUIT_MAX_OPEN_MS: z.coerce.number().int().positive().default(900_000),
    /** How often the probe queue checks whether an open circuit may half-open. */
    PROBE_INTERVAL_MS: z.coerce.number().int().positive().default(30_000),
    /**
     * How long a resolved mail config is reused before Postgres is consulted again. Short
     * enough that a settings change takes effect while the operator is still watching; long
     * enough that it is not a query per message.
     */
    CONFIG_CACHE_TTL_MS: z.coerce.number().int().positive().default(30_000),
    /** Overrides the brand name in mail chrome. Falls back to the template default. */
    EMAIL_BRAND_NAME: z.string().optional(),
    /**
     * Origin of the EMAIL WORKER, used ONLY to render template previews for the staff
     * email-test screen — never to send, which goes through the queue like everything else.
     *
     * The worker now runs from this same image (`dist/workers/email/index.js`) as its own
     * Deployment, so this is a loopback to a sibling pod rather than a call into another
     * repo's service. Kept as an HTTP hop rather than an in-process call because the preview
     * must exercise the same process that actually renders and sends — a preview served by
     * the API would stop proving anything about what lands in an inbox the moment the two
     * diverged. Read only when NOTIFY_QUEUE is on, so `NOTIFY_QUEUE=false` remains a
     * complete rollback with no second variable to remember.
     *
     * ClusterIP in prod (`http://hankha-email-worker-service:8080`); EMAIL_WORKER_PORT
     * locally, which must differ from PORT since both run from one image.
     */
    EMAIL_SEND_BASE_URL: z.string().default('http://localhost:8081'),

    /**
     * Where hankha-whatsapp-send answers.
     *
     * Same ClusterIP `/internal/*` seam as EMAIL_SEND_BASE_URL, reached by the platform
     * console's notification-settings screen: session state, the login QR, the group list,
     * and the config-reload ping that follows a save.
     *
     * The QR is a credential — scanning it grants full control of the WhatsApp account — so
     * the worker keeps its `/internal` surface unauthenticated only because it is unroutable
     * from outside the cluster, and the gate lives on THIS server's route instead.
     *
     * ClusterIP in prod (`http://hankha-whatsapp-send-service:8080`); the worker's own dev
     * port locally.
     */
    WHATSAPP_SEND_BASE_URL: z.string().default('http://localhost:8082'),

    // Storage
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    UPLOAD_DIR: z.string().default('./uploads'),
    /**
     * Public origin of THIS API, used only by the local storage driver to turn `getUrl()`/`save()`'s
     * `/uploads/<key>` into an absolute URL. Empty (default) preserves the legacy relative form,
     * which is correct for same-origin dev (SPA and API share an origin behind the Vite proxy) but
     * silently 404s in production, where the SPA and API live on different subdomains and a
     * relative path resolves against the SPA's own origin instead. Do NOT reuse `WEB_BASE_URL` /
     * `PLATFORM_WEB_URL` — those name the FRONTEND apps' origins, not this API's.
     */
    PUBLIC_API_URL: z.string().default(''),
    UPLOAD_MAX_SIZE_MB: z.coerce.number().positive().default(100),

    UPLOAD_ALLOWED_MIME: zStringList([
      'image/png',
      'image/jpeg',
      'image/webp',
      'image/gif',
      'image/heic',
      'image/heif',
      'image/tiff',
      'image/avif',
      'application/pdf',
    ]),
    S3_ENDPOINT_URL: z.string().optional(),
    S3_BUCKET: z.string().optional(),
    S3_REGION: z.string().default('us-east-1'),
    AWS_ACCESS_KEY_ID: z.string().optional(),
    AWS_SECRET_ACCESS_KEY: z.string().optional(),
    S3_SIGNED_URL_EXPIRE: z.coerce.number().int().positive().default(3600),

    /**
     * Clock skew guard. Pre-signed URLs are only valid inside a window stamped from the signing
     * process's own clock, so a replica on a drifted node serves 403s for every image while its
     * healthy sibling serves fine — a 50/50 coin flip to the user. `s3.adapter` already corrects
     * for this when signing; these two govern the readiness guard that pulls a badly-skewed pod
     * out of the Service entirely.
     *
     * ENFORCE ships OFF, like the other `*_ENFORCE` gates in this file: if EVERY node were skewed,
     * an always-on guard would fail readiness everywhere and take the whole API down — strictly
     * worse than degraded images. Observe the `clock_skew_seconds` metric first, then flip it on.
     */
    CLOCK_SKEW_MAX_SECONDS: z.coerce.number().int().positive().default(300),
    CLOCK_SKEW_ENFORCE: zBool(false),

    /**
     * Transactional mail. See `src/infra/mail/`.
     *
     * `MAIL_PROVIDER` / `MAIL_DEFAULT_FROM` are the canonical names; `EMAIL_PROVIDER` /
     * `EMAIL_FROM` are the DEPRECATED originals, kept because they are what
     * `k8s/prod/config.yaml` actually sets and what `tests/env.setup.ts` deliberately
     * leaves unset so tests get the `console` default. The effective values are derived
     * below as `env.mailProvider` / `env.mailDefaultFrom` — read those, never the raw
     * fields, or a deploy configured the old way silently picks the wrong provider.
     */
    MAIL_PROVIDER: z.enum(['console', 'smtp', 'ses', 'resend']).optional(),
    MAIL_DEFAULT_FROM: z.string().optional(),
    /** `Reply-To` on every outbound message. Unset = none (replies go to the From address). */
    MAIL_REPLY_TO: z.string().optional(),
    /**
     * Language for a recipient we can't resolve one for — see `resolveLocale`. The seven
     * values are the product locales (`SUPPORTED_LANGS` in both portals); a base tag, not
     * BCP-47, because that is what the template catalogues are keyed by.
     */
    MAIL_DEFAULT_LOCALE: z.enum(CONTENT_LOCALES).default(PLATFORM_DEFAULT_LOCALE),

    // Deprecated aliases — see MAIL_PROVIDER above.
    EMAIL_PROVIDER: z.enum(['console', 'smtp', 'ses', 'resend']).default('console'),
    EMAIL_FROM: z.string().default('noreply@business-sync.io'),
    RESEND_API_KEY: z.string().optional(),

    /**
     * Amazon SES (SESv2). Its own credential pair ON PURPOSE: `AWS_ACCESS_KEY_ID` /
     * `AWS_SECRET_ACCESS_KEY` above hold CLOUDFLARE R2 keys for `STORAGE_DRIVER=s3`, and
     * handing those to SES 403s every send. Leave both unset to use the default AWS
     * credential chain (IAM role / IRSA), which is what a k8s deploy should do.
     */
    SES_REGION: z.string().default('ap-southeast-2'),
    SES_FROM_EMAIL: z.string().optional(),
    /** Optional SES configuration set — enables open/click/bounce event publishing. */
    SES_CONFIGURATION_SET: z.string().optional(),
    SES_ACCESS_KEY_ID: z.string().optional(),
    SES_SECRET_ACCESS_KEY: z.string().optional(),

    // SMTP (nodemailer). Also the local-dev path against Mailhog: host=localhost port=1025.
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(587),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    SMTP_SECURE: zBool(false),
    // Where emailed links point. WEB_BASE_URL = the org-user app (the vendor portal);
    // PLATFORM_WEB_URL = the staff console. A staged email-change link prefers the
    // request Origin (validated against ALLOWED_ORIGINS) and falls back to these.
    WEB_BASE_URL: z.string().default('http://localhost:3100'),
    PLATFORM_WEB_URL: z.string().default('http://localhost:3104'),

    // WebAuthn (biometric sign-in — Face ID / Touch ID / Windows Hello)
    /**
     * The Relying Party ID: a bare domain, never a URL and never a port. A credential is
     * bound to it for life, and the browser only releases one when the page's domain is
     * the RP ID or a subdomain of it.
     *
     * Production is the PARENT domain `hankha.la`, deliberately: the portal lives on
     * vendor.hankha.la, so scoping to one subdomain would force staff who use several apps to
     * enrol once per app. Locally every app is on `localhost` (a secure context despite
     * http), so one value covers every port.
     */
    WEBAUTHN_RP_ID: z.string().min(1).default('localhost'),
    /** Shown by the OS prompt ("Sign in to …"), so it is a brand name, not a hostname. */
    WEBAUTHN_RP_NAME: z.string().min(1).default('NAFRI'),
    /**
     * Full origins (scheme + host + port) allowed to complete a ceremony. Checked on every
     * verify — this is the allow-list that stops a credential minted for our RP ID being
     * replayed from someone else's page.
     */
    WEBAUTHN_ORIGINS: zStringList(['http://localhost:3100', 'http://localhost:3101']),
    /**
     * How long a minted challenge stays redeemable. Short by design: the row is the entire
     * replay defence, and a human completes a biometric prompt in seconds.
     */
    WEBAUTHN_CHALLENGE_TTL_SECONDS: z.coerce.number().int().positive().default(300),

    // Rate limiting
    RATE_LIMIT_GLOBAL_PER_MINUTE: z.coerce.number().int().positive().default(300),
  })
  .superRefine((val, ctx) => {
    if (val.STORAGE_DRIVER === 's3') {
      for (const key of ['S3_BUCKET', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY'] as const) {
        if (!val[key]) {
          ctx.addIssue({
            code: 'custom',
            path: [key],
            message: `${key} is required when STORAGE_DRIVER=s3`,
          });
        }
      }
    }

    // The notify queue, same doctrine: fail at BOOT rather than at the first send.
    //
    // NOTIFY_QUEUE on with no Redis would mean every message committing to the outbox and
    // nothing ever draining it; on with no key would mean every message sealing with a key
    // the workers do not share, so all of them dead-letter. Both look perfectly healthy from
    // the outside, which is exactly why they are checked here.
    if (val.NOTIFY_QUEUE) {
      if (!val.REDIS_URL) {
        ctx.addIssue({
          code: 'custom',
          path: ['REDIS_URL'],
          message: 'REDIS_URL is required when NOTIFY_QUEUE=true — there is nowhere to publish to',
        });
      }
      if (Buffer.from(val.NOTIFY_PAYLOAD_KEY, 'base64').length !== 32) {
        ctx.addIssue({
          code: 'custom',
          path: ['NOTIFY_PAYLOAD_KEY'],
          message:
            'NOTIFY_PAYLOAD_KEY must be 32 bytes, base64-encoded, when NOTIFY_QUEUE=true. ' +
            'Generate one with: openssl rand -base64 32',
        });
      }
    }

    // Mail providers fail at BOOT, not at the first send. The old code checked
    // RESEND_API_KEY lazily inside sendEmail, so a misconfigured deploy looked healthy
    // until the first person asked for a password reset — and then only logged.
    const mailProvider = val.MAIL_PROVIDER ?? val.EMAIL_PROVIDER;
    const from = val.MAIL_DEFAULT_FROM ?? val.EMAIL_FROM;
    if (mailProvider === 'ses' && !val.SES_FROM_EMAIL && !from) {
      ctx.addIssue({
        code: 'custom',
        path: ['SES_FROM_EMAIL'],
        message: 'SES_FROM_EMAIL (or MAIL_DEFAULT_FROM) is required when MAIL_PROVIDER=ses',
      });
    }
    if (mailProvider === 'smtp' && !val.SMTP_HOST) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMTP_HOST'],
        message: 'SMTP_HOST is required when MAIL_PROVIDER=smtp',
      });
    }
    if (mailProvider === 'resend' && !val.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        path: ['RESEND_API_KEY'],
        message: 'RESEND_API_KEY is required when MAIL_PROVIDER=resend',
      });
    }

    // Every WebAuthn origin must sit under the RP ID, because the browser refuses to hand a
    // credential to a page that doesn't. A mismatch here is otherwise invisible until the
    // first person taps Face ID and gets an opaque failure, so fail at boot instead.
    for (const origin of val.WEBAUTHN_ORIGINS) {
      let host: string;
      try {
        host = new URL(origin).hostname;
      } catch {
        ctx.addIssue({
          code: 'custom',
          path: ['WEBAUTHN_ORIGINS'],
          message: `${origin} is not a valid origin (expected scheme://host[:port])`,
        });
        continue;
      }
      if (host !== val.WEBAUTHN_RP_ID && !host.endsWith(`.${val.WEBAUTHN_RP_ID}`)) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEBAUTHN_ORIGINS'],
          message: `${origin} is not under WEBAUTHN_RP_ID=${val.WEBAUTHN_RP_ID} — the browser would never release a credential to it`,
        });
      }
    }
  });

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues
    .map((i) => `  • ${i.path.join('.') || '(root)'}: ${i.message}`)
    .join('\n');
  // Use console here: the logger itself depends on validated env.
  console.error(`\n✗ Invalid environment configuration:\n${issues}\n`);
  process.exit(1);
}

const e = parsed.data;

export const env = {
  ...e,
  // Derived, computed once.
  isProd: e.NODE_ENV === 'production',
  isDev: e.NODE_ENV === 'development',
  isTest: e.NODE_ENV === 'test',
  /**
   * Whether /docs and /openapi.json are actually mounted. `setupSwagger` and the root
   * landing page MUST agree: gating the page on ENABLE_DOCS alone hid the docs card in
   * development, which is the one environment where docs are on by default.
   */
  docsEnabled: e.ENABLE_DOCS || e.NODE_ENV !== 'production',
  cookieSecure: e.NODE_ENV === 'production',
  accessTtlSec: e.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
  refreshTtlSec: e.REFRESH_TOKEN_EXPIRE_DAYS * 24 * 60 * 60,
  rememberTtlSec: e.REMEMBER_ME_EXPIRE_DAYS * 24 * 60 * 60,
  shortTtlSec: e.SHORT_SESSION_EXPIRE_HOURS * 60 * 60,
  sessionAbsoluteMaxSec: e.SESSION_ABSOLUTE_MAX_DAYS * 24 * 60 * 60,
  resetTtlSec: e.RESET_TOKEN_EXPIRE_HOURS * 60 * 60,
  /** Effective mail provider — MAIL_PROVIDER wins, EMAIL_PROVIDER is the legacy fallback. */
  mailProvider: e.MAIL_PROVIDER ?? e.EMAIL_PROVIDER,
  /** Effective default From — MAIL_DEFAULT_FROM wins, EMAIL_FROM is the legacy fallback. */
  mailDefaultFrom: e.MAIL_DEFAULT_FROM ?? e.EMAIL_FROM,
  webauthnChallengeTtlSec: e.WEBAUTHN_CHALLENGE_TTL_SECONDS,
  uploadMaxBytes: Math.floor(e.UPLOAD_MAX_SIZE_MB * 1024 * 1024),
} as const;

export type Env = typeof env;
