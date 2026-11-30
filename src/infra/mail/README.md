# `infra/mail` — transactional email

Everything NAFRI sends by email goes through here: invites, password resets, and the
staged email-change pair. One provider interface, four transports, five locales.

## Why it lives here and not in `packages/mail`

`business-sync` is not a monorepo. There is no root `package.json` and no workspace, and
every app under `apps/` is its own git repo. A sibling `packages/mail` would be tracked by
none of them, could not be `COPY`ed into the backend's Docker build context, and would
fail `tsconfig.build.json`'s `rootDir: "src"`. `src/infra/` is where cross-cutting I/O
adapters already live (`clock`, `images`, `prisma`, `realtime`, `redis`, `storage`), and
`storage/` is the pattern this module copies: an interface, adapters, and a lazy factory
picked by one env var.

## Quick start

```bash
# Dev default — logs the message (link included) to the terminal. Sends nothing.
MAIL_PROVIDER=console

# Real delivery locally, no AWS needed. Run Mailhog, open http://localhost:8025
docker run -d -p 1025:1025 -p 8025:8025 mailhog/mailhog
MAIL_PROVIDER=smtp SMTP_HOST=localhost SMTP_PORT=1025 SMTP_SECURE=false
```

Mailhog is the only way to see a template as a mail client renders it. `console` will not
show you a broken layout.

## Environment

| Variable                                                              | Notes                                                                                   |
| --------------------------------------------------------------------- | --------------------------------------------------------------------------------------- |
| `MAIL_PROVIDER`                                                       | `console` \| `ses` \| `smtp` \| `resend`. Default `console`.                            |
| `MAIL_DEFAULT_FROM`                                                   | Default `From` on every message.                                                        |
| `MAIL_REPLY_TO`                                                       | Optional `Reply-To`.                                                                    |
| `MAIL_DEFAULT_LOCALE`                                                 | `en` \| `lo` \| `th` \| `zh` \| `vi`. Used when a recipient's locale can't be resolved. |
| `SES_REGION`                                                          | Default `ap-southeast-2`.                                                               |
| `SES_FROM_EMAIL`                                                      | Must be a **verified** SES identity.                                                    |
| `SES_CONFIGURATION_SET`                                               | Optional; enables open/click/bounce publishing.                                         |
| `SES_ACCESS_KEY_ID` / `SES_SECRET_ACCESS_KEY`                         | Optional. Omit both to use the default AWS credential chain (IAM role / IRSA).          |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_SECURE` | nodemailer.                                                                             |
| `RESEND_API_KEY`                                                      | Required when `MAIL_PROVIDER=resend`.                                                   |
| `WEB_BASE_URL`                                                        | Origin every invite and reset link is built from. **Include the scheme.**               |

`EMAIL_PROVIDER` and `EMAIL_FROM` are the deprecated originals. They are still read as a
fallback (`env.mailProvider` / `env.mailDefaultFrom` are the effective values) so a deploy
configured the old way keeps working. Read those derived fields, never the raw ones.

Misconfiguration fails at **boot**, not at the first send: `config/env.ts`'s `superRefine`
rejects `ses` without a from-address, `smtp` without a host, and `resend` without a key.

> ⚠ **`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY` are not SES credentials here.** They
> hold **Cloudflare R2** keys for `STORAGE_DRIVER=s3`. SES has its own `SES_*` pair; using
> the shared ones 403s every send and the error reads like an IAM policy problem.

## Sending

Import the service, never a provider:

```ts
import { sendUserInvite, sendPasswordReset } from '@/infra/mail/mail.service';

await sendUserInvite({
  to: member.user.email,
  inviteUrl: buildInviteUrl(token),
  organizationName: org.name,
  invitedByName: member.invited_by?.name,
  expiresAt,
  userId: member.user.id, // -> the user's own language, if they picked one
  organizationId: member.organization_id, // -> the tenant default otherwise
});
```

**Failure policy belongs to the caller.** This layer throws; each of the nine call sites
already has a different correct response and keeps it — forgot-password swallows to avoid
an account-existence oracle, invites log and still return a usable link rather than roll
back a created org, email-change logs and leaves the change staged for a retry.

Sending is synchronous by default. With `NOTIFY_QUEUE=true` the callers in
`src/infra/notify/notify.email.ts` publish to the outbox and queue instead, and the email
worker (`src/workers/email`) sends through this same `mail.service.ts`.

## Locale

`User` has no locale column, so `resolveLocale` walks what does exist, most specific first:

1. an explicit `locale` argument
2. `MePreferences.locale` — the BCP-47 tag both portals write via `PUT /me/preferences`,
   stored as JSON in a `setting` row keyed `me.preferences:<userId>`
3. `Organization.locale`
4. `MAIL_DEFAULT_LOCALE`

An invite lands on (3) by nature: the invitee's account is seconds old and has no
preferences row. For `POST /auth/forgot-password`, which knows only an email address, the
org is found via the user's oldest membership.

Expiry times render in the org's `timezone`, not UTC.

## Adding a provider

1. `providers/<name>.provider.ts` — a class implementing `MailProvider`, taking its client
   as a **constructor parameter with a default** so tests can inject a fake instead of
   reaching for `jest.mock` on an ESM module.
2. Add the name to `MailDriver` in `mail.interface.ts`.
3. Add a `case` in `getMailProvider()`. The `default` arm is an exhaustiveness check, so
   forgetting this is a compile error rather than a silent fall back to `console`.
4. Add its env vars and a `superRefine` guard in `config/env.ts`.

## Adding an email type

1. `templates/<name>.ts` — a function returning `{ subject, html, text }`, built from
   `renderLayout` / `renderText`.
2. Add its strings to `i18n/en.ts`; the other four catalogues are typed `MailStrings`, so
   the compiler tells you exactly what's missing.
3. A `sendX` wrapper in `mail.service.ts`, or just call `sendTemplated`.

No provider code changes. Attachments (a PDF/CSV report, say) work by passing
`attachments` — SES carries them because it sends raw MIME.

## SES notes

- Package is **`@aws-sdk/client-sesv2`**. `@aws-sdk/client-ses` is the legacy v1 API.
- Sends use `Content.Raw`, never `Content.Simple`. **Simple send cannot carry
  attachments** — SES accepts the call and silently drops them.
- **Verify a sending identity** (domain preferred over a single address) and publish the
  DKIM CNAMEs before switching `MAIL_PROVIDER=ses`. An unverified `From` is rejected.
- **Request production access.** A new SES account is in the _sandbox_, where it will only
  deliver to _verified recipient_ addresses — so invites to real customers fail while
  everything looks correctly configured. Sandbox also caps sending at 200 messages/day.
- In k8s, prefer the pod's IAM role over static keys: leave `SES_ACCESS_KEY_ID` and
  `SES_SECRET_ACCESS_KEY` unset and the SDK's default chain takes over.

## Tests

```bash
npm test -- src/infra/mail
```

No CI runs backend tests — the only workflow builds a Docker image on push to `main` — so
run them locally.
