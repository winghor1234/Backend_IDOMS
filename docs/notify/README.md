# Notify stack — read this first

The two documents beside this one, `CUTOVER.md` and `HANDOFF.md`, were written on
2026-09-06 inside `apps/hankha-notify-contract`, when the notify stack was **five repos**.
They are kept because their landmines and their cutover gate are still the best record of
why this system is shaped the way it is — but they describe a topology that no longer
exists. Read this page first, then read them with the corrections below applied.

## What the stack is now

Three repos, not five:

| Repo | Runs |
|---|---|
| `hankha-backend` | The API, the outbox relay, the results worker, **and the email worker** — the last as a second entrypoint on the same image (`node dist/workers/email/index.js`), deployed as its own k8s Deployment. Also owns the **wire contract**. |
| `hankha-whatsapp-send` | The WhatsApp worker. Separate because its PVC *is* the WhatsApp login (`replicas: 1`, `Recreate`). Receives the one generated contract copy. |
| `hankha-notify-console` | Ops UI. Reads Postgres and Redis directly, never the backend API. Holds **no** contract copy — just its own queue-name constants. |

`hankha-notify-contract` and `hankha-email-send` are gone.

## Corrections to CUTOVER.md and HANDOFF.md

Everything below is stated wrongly in those two files now.

- **The contract lives here**, at `src/infra/notify/contract/notify.contract.ts`, and is the
  source of truth. `sync.sh` in the old repo is now `scripts/sync-notify-contract.sh` here,
  and it has **one** destination (hankha-whatsapp-send), not four. Its `--check` mode is
  what CI runs to catch drift — the old one was advertised but wired to nothing.
- **The email worker is not a separate service.** `EMAIL_SEND_BASE_URL` /
  `EMAIL_SEND_URL` now point at the email worker's own ClusterIP Service
  (`hankha-email-worker-service:8080`), which still serves `POST /internal/render` and
  `GET /internal/templates` exactly as before.
- **There is no second template tree and no second locale catalogue.** The worker renders
  from `src/infra/mail/templates/` and `src/infra/mail/i18n/` — the same files the inline
  path uses. HANDOFF's landmine about silent template drift between two copies is therefore
  *resolved by construction*, and `scripts/notify-preview-drift.ts` no longer has two trees
  to compare.
- **There is one local Redis, on 6380**, in this repo's `docker-compose.yml`, which also now
  runs Mailhog (1026 SMTP / 8026 UI). The old second Redis on 6381 is gone. That split was
  a live trap: producer on 6380, consumers on 6381, every send reporting `enqueued: true`
  with nothing ever consuming it.
- **The worker speaks every provider the API does** — SES, Resend, SMTP, console — because
  it uses the same factory. The old `hankha-email-send` could only do SMTP, and its prod
  ConfigMap still said `SMTP_HOST: CHANGEME`, while the backend is configured for SES. A
  cutover in that state would not have delivered mail.
- **`src/infra/mail/` is no longer wholly deletable.** CUTOVER.md step 5 scopes a ~1,989
  line deletion; that scope is now wrong. The worker sends through `mail.service.ts` and
  renders from `templates/` + `i18n/`, so what actually becomes deletable when
  `NOTIFY_QUEUE=false` support is dropped is just the inline branches in
  `src/infra/notify/notify.email.ts` and the parts of `mail.service.ts` only they reach.
  The i18n tree stays put — it no longer needs to "move".

## The defect that was open (and what remains of it)

`sendInvoice` and `sendGeneric` in `src/infra/notify/notify.email.ts` used to have **no
`NOTIFY_QUEUE=false` fallback** — they always wrote an outbox row. Production does not set
`NOTIFY_QUEUE`, so it defaults to `false`, which means `enqueueEnvelope()` no-ops and
`sweepOutbox()` returns early, so those rows sat `PENDING` with nothing draining them.

`sendInvoice` is gone (the invoice email was removed with the billing feature; the shared wire
contract still names an `invoice` payload type, which the email worker now refuses).
`sendGeneric` still has no inline fallback, but its only caller is `sendTemplated`, which does.
Anything new that calls `sendGeneric` directly reintroduces the trap.

## What is still accurate in those files

- The 8 landmines in HANDOFF.md, except the template-drift one (see above).
- The 6 "never confirmed — check before trusting" pre-flight items — with one now closed:
  the backend's k8s probes were `tcpSocket`, so `/healthz` and `/readyz` were never
  actually called and a pod that had lost its database still passed readiness and kept
  taking traffic. `k8s/prod/deployment.yaml` uses `httpGet` now, and the new email worker
  was written that way from the start.
- The cutover sequence and its gate: deploy with the flag off, flip it, **observe one real
  send**, and only then remove the rollback path.
- Every drill in HANDOFF.md's drills section.

## Diagnosing a bad SMTP config

```bash
npm run smtp:doctor
```

Five checks in the order the failures actually happen — config shape, DNS, TCP, the
handshake, and a dump of what is in force. It sends nothing: `verify()` stops after
EHLO + STARTTLS + AUTH, so it is safe against production credentials.

The thing to understand about its output is the provenance on every line — `(from the
database)`, `(from .env)`, `(from the built-in default)`. Mail settings resolve
`database ?? env ?? default`, so a host can have a perfectly good `.env` that nothing is
using because someone saved an SMTP account in the platform console. This script reads the
same resolver the running worker reads, which is the only way to tell those two apart.

It was `scripts/smtp-doctor.ts` in the deleted `hankha-email-send` repo, where it could
only ever read `process.env`.

Two files did NOT come across with it. `smtp-diagnostics/smtp-mailer.ts` was a second
nodemailer transport, duplicating `src/infra/mail/providers/smtp.provider.ts`, and
`text-fallback-html.ts` was its one-line `<pre>` wrapper. Porting them would have
reintroduced exactly the duplication this consolidation removed — and worse, a doctor that
builds its own client can pass while the thing that actually sends is misconfigured. The
handshake check goes through the real provider instead.

The same handshake is available at runtime on the worker's `POST /internal/smtp/verify`,
which is what the platform console's "test connection" button calls.
