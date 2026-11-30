# Cutover runbook

Everything in the plan is built except the last step: **deleting `hankha-backend/src/infra/mail/`**.
That step is deliberately not done yet, and this file says why, what it will take, and what the
deletion actually looks like now that the code exists.

## Where the stack lives

All four projects sit under `business-sync/apps/`, beside `hankha-backend`, following that
directory's `hankha-*` naming:

| Was | Now |
|---|---|
| `message-queue/contracts` | `apps/hankha-notify-contract` — and this file, and `docker-compose.yml` |
| `message-queue/email-send` | `apps/hankha-email-send` |
| `message-queue/whatsapp-send` | `apps/hankha-whatsapp-send` |
| `message-queue/notify-console` | `apps/hankha-notify-console` |

`sync.sh` resolves its destinations from `apps/`, so it works from this directory with no
arguments. The local Redis (6381) + Mailhog (8026) stack is `docker compose up` **here**.

## Why it is not done yet

`NOTIFY_QUEUE` defaults to `false`, which means the backend still sends inline today. Deleting
the mail code now would:

1. **Strand the rollback.** `notify.email.ts` routes to `mail.service` when the flag is off. That
   branch *is* the rollout safety net — deleting it makes `NOTIFY_QUEUE=true` a one-way door.
2. ~~**Break the platform-admin email test screen**~~ — **done, 2026-09-06.** Preview now renders
   in the worker (`POST /internal/render`); the backend proxies to it whenever `NOTIFY_QUEUE` is
   on, and still renders inline when it is off. See "Preview moved to the worker" below.
3. Remove the ability to compare old and new output side by side, which is the cheapest way to
   catch a template regression.

The plan's gate is **one real send observed in prod**. That gate has not been met, so the delete
has not been made.

## What is already true

| | Status |
|---|---|
| Contract, outbox, relay, results worker, publisher | built, drilled |
| Nine call sites repointed at `@/infra/notify/notify.email` | done — import line only |
| `invoice-send.service.ts` direct-provider bypass | refactored onto the queue |
| Prisma model + migration `20260906203000_notification_outbox` | applied |
| Metering `dedupeKey` fix | done, proven: 3 reports → 1 `usage_event` row |
| All seven locales in the worker | done, proven end to end |
| `email-send`, `whatsapp-send` entrypoints + k8s | built |
| `notify-console` | built |
| Preview via worker `/internal/render` + `/internal/templates` | **done 2026-09-06**, verified live |
| `scripts/notify-preview-drift.ts` (backend↔worker template diff) | **new** — 28/28 identical |

## The sequence

1. **Set `NOTIFY_QUEUE=true` in dev.** Watch `notification_outbox` and the console. Confirm rows
   go `PENDING → PUBLISHED → SENT` and nothing sits in `PENDING`.
2. ~~**Move template preview to the worker.**~~ **DONE 2026-09-06.** `hankha-email-send` now
   serves `POST /internal/render` and `GET /internal/templates`; `email-tests.service.ts` proxies
   to them under `NOTIFY_QUEUE`, and `hankha-notify-console` gained its own `/preview` tab that
   calls the worker directly. Before step 4, run the drift check — it compares both copies of
   every template in every locale and is what CUTOVER means by "compare old and new side by side":

   ```bash
   cd apps/hankha-backend && npx tsx --env-file=.env scripts/notify-preview-drift.ts
   ```

   Its first run found `formatExpiry` hardcoded to `Intl.DateTimeFormat('lo')` in the worker's
   copy — a Lao month name in the expiry line of every non-Lao email. Fixed; now 28/28 identical.
3. **Deploy to prod with `NOTIFY_QUEUE=false`.** Confirm both workers connect, `/readyz` is green,
   and the relay logs a start line. Nothing changes behaviourally.
4. **Flip `NOTIFY_QUEUE=true` in prod. Observe one real send** — outbox row to `SENT`, one
   `usage_event`, the mail actually delivered. This is the gate.
5. **Then delete.** See below.

## What the delete actually removes

⚠ **`src/infra/mail/i18n/` is NOT deletable, contrary to the original plan.** The invoice **PDF**
is still rendered backend-side — deliberately, so the Chromium semaphore stays where it is — and
`invoice-html.ts`, `invoice-doc.ts` and `platform-admin.schema.ts` all render against that same
catalogue. The workers got their own copy; the backend keeps needing one.

So the i18n catalogue **moves**, it does not go:

```
src/infra/mail/i18n/  →  src/infra/notify/i18n/     (809 lines, 7 locales — KEEP)
```

and everything else goes:

```
src/infra/mail/providers/     console, ses, smtp, resend + tests
src/infra/mail/templates/     6 templates + tests   (the worker renders these now)
src/infra/mail/mail.service.ts  mail.interface.ts  index.ts
src/infra/mail/mime.ts  retry.ts  rejection.ts  README.md
                                                    ≈ 1,989 lines
```

Plus:

- **Dependencies:** `nodemailer`, `@types/nodemailer`, `@aws-sdk/client-sesv2`
- **Env (35 declarations in `src/config/env.ts`)**: `MAIL_PROVIDER`, `MAIL_DEFAULT_FROM`,
  `MAIL_REPLY_TO`, `EMAIL_PROVIDER`, `EMAIL_FROM`, `SES_*`, `SMTP_*`, `RESEND_API_KEY`, and the
  matching blocks in `.env.example` and `k8s/prod/config.yaml`, and the `hankha-mail-prod` Secret
  mount. **`MAIL_DEFAULT_LOCALE` stays** — locale resolution stays backend-side, and the PDF needs it.
- **Code that follows the delete:** the `inlineMail` branches in `notify.email.ts`,
  `EmailTestsService.renderInline()` plus the `TEMPLATES`/`DEFAULTS`/`throwawayToken` block above
  it in `email-tests.service.ts` (all of it the same rollback, and the catalogue then comes wholly
  from the worker — keep `overlayProducerTtls`, which states the two lifetimes only this server
  knows), `scripts/notify-preview-drift.ts` (nothing left to compare against), and
  `setMailUsageSink` in `usage.sinks.ts` (the queued path reports through `setNotifyUsageSink`).

## Preview moved to the worker (step 2, done)

Whichever process owns the markup owns the preview — otherwise the screen built to prove what
lands in an inbox is proving a copy that no longer sends. So the seam follows `NOTIFY_QUEUE`:

| | `NOTIFY_QUEUE=false` (rollback) | `NOTIFY_QUEUE=true` |
|---|---|---|
| Renders | `src/infra/mail/templates/` in-process | worker `POST /internal/render` |
| Catalogue | local `TEMPLATES` | worker `GET /internal/templates`, with this server's two real TTLs overlaid |
| Provider reported | this server's `MAIL_PROVIDER` | the worker's — it owns the transport now |
| Worker unreachable | n/a | `503` naming `EMAIL_SEND_BASE_URL` |

New config, defaulting to the local dev port so nothing has to be set to keep working:
`EMAIL_SEND_BASE_URL` on hankha-backend and `EMAIL_SEND_URL` on hankha-notify-console (both
wired into `k8s/prod/config.yaml` pointing at `hankha-email-send-service:8080`).

Two things stayed where they were on purpose. The **anti-phishing control** moved intact — the
worker mints every URL from its own link builders with a throwaway `EMAILTEST-` token, and its
request schema is `.strict()`, so `invite_url` from a caller is a 400 rather than a link to a
stranger's domain from our sending identity. And the **producer still resolves the two expiry
lifetimes** it alone knows (`INVITE_TTL_MS`, `RESET_TOKEN_EXPIRE_HOURS`) rather than letting the
worker's constants stand in, so a staging box with a 1-hour reset window renders 1 hour.

`/internal/*` is ClusterIP and unauthenticated, matching `/metrics` beside it: nothing there
sends, writes, or returns a credential. An Ingress would mean a shared secret plus a
NetworkPolicy — not before somebody asks for one.

## Behaviour changes to accept

1. **`MailRejectedError` → HTTP 422 is gone.** An enqueued send has no request left to answer. A
   bad recipient now lands as `notification_outbox.status = FAILED` with `last_error`, visible in
   notify-console.
2. **Six `emailed` booleans change meaning.** `invite_emailed`, `emailed`, `inviteEmailed`,
   `delivers` now mean *durably accepted* — a **stronger** promise than the old "the provider took
   it". Field names unchanged.
3. **`email-tests.service.ts` returns `message_id`** instead of a provider id when queued, with
   `provider: 'queue'`. The response gained a field; nothing was removed.
4. **Redis is no longer fully optional for mail** — but only for *latency*. With the outbox, Redis
   down means delayed mail, never lost mail, so `redis/client.ts`'s governing rule still holds.

## Rollback

Set `NOTIFY_QUEUE=false`. That is the entire rollback, and it works right up until step 5 — which
is exactly why step 5 is last.
