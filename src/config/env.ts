import { config } from 'dotenv';
import { z } from 'zod';
import { CONTENT_LOCALES, PLATFORM_DEFAULT_LOCALE } from '@/common/locale/locales';

// dotenv 17 prints an env-injection banner by default; keep boot/test output clean.
config({ quiet: true });


const zBool = (def: boolean) => z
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

    REALTIME_BROKER: z.enum(['postgres', 'memory']).default('postgres'),
    ENABLE_DOCS: zBool(false),

    // Auth / JWT
    JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
    JWT_ALGORITHM: z.literal('HS256').default('HS256'),
    ACCESS_TOKEN_EXPIRE_MINUTES: z.coerce.number().int().positive().default(15),
    REFRESH_TOKEN_EXPIRE_DAYS: z.coerce.number().int().positive().default(7),
    SESSION_ABSOLUTE_MAX_DAYS: z.coerce.number().int().positive().default(30),
    REMEMBER_ME_EXPIRE_DAYS: z.coerce.number().int().positive().default(30),
    SHORT_SESSION_EXPIRE_HOURS: z.coerce.number().int().positive().default(12),
    RESET_TOKEN_EXPIRE_HOURS: z.coerce.number().int().positive().default(12),
    REFRESH_COOKIE_NAME: z.string().default('refresh_token'),
    REFRESH_COOKIE_PATH: z.string().default('/api/v1/auth'),
    COOKIE_DOMAIN: z.string().optional(),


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
    REDIS_URL: z.string().default(''),
    NOTIFY_QUEUE: zBool(false),
    NOTIFY_PAYLOAD_KEY: z.string().default(''),
    EMAIL_WORKER_PORT: z.coerce.number().int().positive().optional(),
    /** Sends in flight per pod on the fast lane. I/O-bound, so this can exceed core count. */
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(8),
    /** Deliberately lower than the fast lane — bulk must never be able to starve it. */
    BULK_CONCURRENCY: z.coerce.number().int().positive().default(4),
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
    CONFIG_CACHE_TTL_MS: z.coerce.number().int().positive().default(30_000),
    /** Overrides the brand name in mail chrome. Falls back to the template default. */
    EMAIL_BRAND_NAME: z.string().optional(),
    EMAIL_SEND_BASE_URL: z.string().default('http://localhost:8081'),
    WHATSAPP_SEND_BASE_URL: z.string().default('http://localhost:8082'),

    // Storage
    STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
    UPLOAD_DIR: z.string().default('./uploads'),
    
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
    CLOCK_SKEW_MAX_SECONDS: z.coerce.number().int().positive().default(300),
    CLOCK_SKEW_ENFORCE: zBool(false),
    MAIL_PROVIDER: z.enum(['console', 'smtp', 'ses', 'resend']).optional(),
    MAIL_DEFAULT_FROM: z.string().optional(),
    /** `Reply-To` on every outbound message. Unset = none (replies go to the From address). */
    MAIL_REPLY_TO: z.string().optional(),
    MAIL_DEFAULT_LOCALE: z.enum(CONTENT_LOCALES).default(PLATFORM_DEFAULT_LOCALE),

    // Deprecated aliases — see MAIL_PROVIDER above.
    EMAIL_PROVIDER: z.enum(['console', 'smtp', 'ses', 'resend']).default('console'),
    EMAIL_FROM: z.string().default('noreply@business-sync.io'),
    RESEND_API_KEY: z.string().optional(),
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

    // SMS gateway for the notifications module (ການແຈ້ງເຕືອນ). `none` = SMS fail with "no provider";
    // `log` = write the SMS to the log and count it as sent (dev / demo). A real gateway is still open (Q11).
    SMS_PROVIDER: z.enum(['none', 'log']).default('none'),
    SMS_API_KEY: z.string().optional(),

    WEB_BASE_URL: z.string().default('http://localhost:3100'),
    PLATFORM_WEB_URL: z.string().default('http://localhost:3104'),


    WEBAUTHN_RP_ID: z.string().min(1).default('localhost'),
    /** Shown by the OS prompt ("Sign in to …"), so it is a brand name, not a hostname. */
    WEBAUTHN_RP_NAME: z.string().min(1).default('NAFRI'),

    WEBAUTHN_ORIGINS: zStringList(['http://localhost:3100', 'http://localhost:3101']),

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
