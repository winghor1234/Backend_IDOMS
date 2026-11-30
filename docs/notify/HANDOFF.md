# Notify stack — session handoff

Written 2026-09-06 to carry context into a fresh chat. Start a new session from
`/Users/pern/Documents/work/business-sync` and read this file plus
[`CUTOVER.md`](CUTOVER.md) (the runbook) before touching anything.

Some of this loads automatically: the business-sync memory index has a `_Notify stack:_`
line pointing at `hankha-notification-queue-architecture.md`, `notify-locale-parity.md`
and `dev-redis-unreachable-from-laptop.md`.

---

## What this is

`hankha-backend` used to send every transactional email **synchronously, inline with the
HTTP request**. A backend crash, a redeploy, or a slow provider silently lost the mail —
there was no record it was ever meant to be sent.

The stated requirement was: *"I want to make sure my email will work, even if the API
`hankha-backend` doesn't work."*

The answer is a **transactional outbox + BullMQ**: Postgres owns state, Redis owns timing.
This mirrors the split `print.delivery.ts` already uses in the backend, so it is house
style rather than a new pattern. The only way a message is now lost is if Postgres loses a
committed transaction.

## Where everything lives

Everything moved out of `~/Documents/work/message-queue/` into the monorepo on 2026-09-06.
That directory is gone; do not look for it.

| Project | Path | Port | Role |
|---|---|---|---|
| Contract | `apps/hankha-notify-contract` | — | The versioned envelope + `sync.sh`. Not a service. |
| Email worker | `apps/hankha-email-send` | 8081 | Consumes `notify-email-fast` / `-bulk`, renders 7 locales, sends via SES/SMTP. |
| WhatsApp worker | `apps/hankha-whatsapp-send` | 8082 | Consumes `notify-whatsapp` over one open-wa session. |
| Ops console | `apps/hankha-notify-console` | 8083 | Outbox browser, DLQ replay, circuit state, WA QR. Reads Redis + Postgres **directly**. |
| Producer | `apps/hankha-backend/src/infra/notify/` | 8080 | Publisher, outbox, relay, results worker. |

`hankha-notify-contract` and `hankha-notify-console` are **not git repos yet** — unlike
every sibling under `apps/`. Decide whether they get their own remotes.

### The contract is copied, not imported

There is no workspace. `src/notify.contract.ts` is the source; four generated copies live
in the consumers. **Never edit a copy** — change the source, then:

```bash
cd /Users/pern/Documents/work/business-sync/apps/hankha-notify-contract && ./sync.sh
```

`./sync.sh --check` exits 1 on drift (use it in CI / pre-commit).

## Status

**Built, and drilled against live Redis/Postgres/SMTP — proven, not assumed:**

- Redis down → 5 published → all rows `PENDING`, nothing lost → Redis back → relay
  published all 5 → all delivered.
- Producer killed between "provider accepted" and "outbox closed" → `notify-results` held
  the outcomes durably on Redis → a fresh process closed every row. No replay, no human.
- Provider outage → circuit opened, lanes paused, **zero dead letters** → probe succeeded
  → backlog drained. No human action.
- 3 outcome reports for one message → exactly **1** `usage_event` row.
- All seven locales rendered and delivered, zero fallback warnings.

**Test counts (all passing from the current locations):**

```
hankha-notify-contract    24     hankha-notify-console   tsc clean
hankha-email-send        119     hankha-backend (notify)   7
hankha-whatsapp-send      74     hankha-backend (platform-admin + mail + notify)  252
```

The backend's full suite is 4052/4053 — the one failure is pre-existing and unrelated
(`src/modules/me/me.test.ts:62` asserts `theme === 'system'`; commit `78f01a1` changed the
default to `'light'`).

**Not done, deliberately: `hankha-backend/src/infra/mail/` is still there.**

`NOTIFY_QUEUE` defaults to `false`, and `notify.email.ts` routes back to the inline path
when it's off. **That branch is the rollback.** Deleting it now makes turning the queue on
a one-way door. The gate is one real send observed in prod. Full sequence in `CUTOVER.md`.

## The next step

From `CUTOVER.md`, in order. **Step 2 is done** (2026-09-06) — the blocker is now step 3,
which needs a deploy:

1. `NOTIFY_QUEUE=true` in dev. Watch rows go `PENDING → PUBLISHED → SENT`.
2. ~~Move template preview to the worker.~~ **DONE.** `hankha-email-send` serves
   `POST /internal/render` + `GET /internal/templates`; `email-tests.service.ts` proxies to
   them under `NOTIFY_QUEUE` (and still renders inline when it is off, so the rollback is
   intact); `hankha-notify-console` gained a `/preview` tab calling the worker directly.
   Verified live end to end — 28/28 template×locale renders byte-identical across both
   copies. Run `scripts/notify-preview-drift.ts` (below) before step 4.
3. Deploy to prod with `NOTIFY_QUEUE=false`. Confirm workers connect, `/readyz` green.
   `EMAIL_SEND_BASE_URL` / `EMAIL_SEND_URL` are already in both `k8s/prod/config.yaml`.
   Note `NOTIFY_QUEUE` itself is still absent from the backend's prod ConfigMap — it
   defaults to `false`, so today that is correct, but step 4 means adding it explicitly.
4. Flip `NOTIFY_QUEUE=true` in prod, observe one real send. **This is the gate.**
5. Then delete — see `CUTOVER.md` for exactly what goes (~1,989 lines) and what stays.

## Landmines

Non-obvious things that already cost time. Re-reading these is cheaper than rediscovering
them.

1. **The two template copies had already drifted, silently.** The worker's `layout.ts` was
   an older fork: `formatExpiry` hardcoded `Intl.DateTimeFormat('lo')`, so under
   `NOTIFY_QUEUE=true` every English, Thai, Chinese, Vietnamese, Japanese and Korean email
   would have carried a Lao month name in its expiry line — "13 ກັນຍາ 2026" inside an
   otherwise fully translated message. `<html lang>` had drifted too (`lo` vs `en`). Both
   fixed, but the mechanism is the lesson: **nothing resyncs these two trees.** `sync.sh`
   copies the contract, not the templates. Run the drift check after any template change
   and before step 4:

   ```bash
   cd apps/hankha-backend && npx tsx --env-file=.env scripts/notify-preview-drift.ts
   ```

   Align `WEB_BASE_URL` on both sides first, or every link differs and buries the signal.

2. **`src/infra/mail/i18n/` is NOT deletable**, contrary to the original plan. The invoice
   **PDF** is still rendered backend-side (deliberately — the Chromium semaphore stays put)
   and `invoice-html.ts`, `invoice-doc.ts` and `platform-admin.schema.ts` render against
   that same catalogue. It **moves** to `src/infra/notify/i18n/`; it does not go.

3. **Email `UsageEvent` used `dedupe_key: randomUUID()`.** Correct for a synchronous send,
   but with at-least-once delivery every retry wrote another billable row. Fixed —
   `messageId` is now the deterministic key — but the mechanism is worth knowing: it is
   invisible until a billing report is wrong.

4. **`buildOpenWaConfig()` deletes ~60 `WA_*` keys from `process.env`**, and `env.ts` uses
   lazy getters over `process.env`. Any `env.WA_*` read *after* the client boots silently
   returns the default. Harmless for the CLI scripts, a real bug for a long-running worker.
   The worker snapshots its config before booting the client — keep it that way.

5. **The probe queue must be per-channel.** A BullMQ worker consumes every job on its queue
   and cannot filter by name, so a shared `notify-probe` meant the email worker ate
   WhatsApp's recovery ticks — a breaker that never recovers. Now `probeQueueFor(channel)`.

6. **`getRedis()` is lazy.** A process that has never enqueued anything has
   `isRedisHealthy() === false` for that reason alone — so the relay must touch the
   connection *before* reading the latch, or a freshly booted pod never sweeps. That is
   exactly the recovery case the relay exists for.

7. **The outbox seals the whole payload (AES-256-GCM)** — it does not store a token
   reference, as the plan originally called for. Reset tokens are stored *hashed*, so a
   relay picking up a `PENDING` row after a Redis outage could not re-derive the URL.
   `NOTIFY_PAYLOAD_KEY` must be byte-identical in the backend and every worker: 32 bytes,
   base64 (`openssl rand -base64 32`). The backend refuses to boot otherwise when
   `NOTIFY_QUEUE=true`.

8. **`shouldFlow` must be `state === 'CLOSED'`**, not `state !== 'OPEN'`. The latter
   resumed both lanes on entering `HALF_OPEN` and flooded a dead provider.

## Local dev rig

The shared dev Redis (`192.168.61.31:30020`) is on a subnet this laptop cannot route to.
Use the local stack instead:

```bash
cd /Users/pern/Documents/work/business-sync/apps/hankha-notify-contract && docker compose up -d
```

Redis on **6381** (`noeviction` + `appendonly`, both required), Mailhog SMTP **1026** /
UI **8026**. Ports were chosen to sit beside the backend's own compose stack (Postgres
5433, Redis 6380) rather than fight it.

Then, each in its own terminal:

```bash
cd apps/hankha-email-send    && npm run dev
cd apps/hankha-whatsapp-send && npm run dev
cd apps/hankha-notify-console && npm run dev
```

Health: `curl localhost:8081/healthz` (also 8082, 8083); `/readyz` and `/metrics` too.
Preview: `curl localhost:8081/internal/templates`, and the console tab at
`http://localhost:8083/preview`.

**Env files: all four projects are complete as of 2026-09-06.** Each has a commented
`.env.example` and a working, gitignored `.env` (mode 600). All three services were booted
from their `.env` alone and verified: `redis:true`, console `db:true`, `/preview` 200.

- The workers' `.env` files used to predate the queue work and lacked `REDIS_URL`,
  `NOTIFY_PAYLOAD_KEY` and `PORT`, so `npm run dev` exited(1). Fixed — the queue block was
  **appended**, leaving the existing SMTP and open-wa session config untouched.
- `hankha-notify-console` had no `.env` at all. Created, pointed at the backend's dev
  database (`localhost:5432/hankha-dev`) for local use only.
- `hankha-notify-contract` reads no environment variables itself. Its `.env` exists purely
  for `docker-compose.yml`, whose host ports are now `${VAR:-default}` — an absent `.env`
  yields the identical stack.
- Ports are `8081/8082/8083`, never 8080: hankha-backend owns 8080 locally. In k8s every
  worker is 8080, one pod each.

`NOTIFY_PAYLOAD_KEY` was generated once and written to hankha-backend, hankha-email-send
and hankha-whatsapp-send — verified byte-identical, 32 bytes decoded. notify-console and
notify-contract deliberately do **not** hold it. `NOTIFY_QUEUE=false` was written into the
backend's `.env` explicitly; behaviour is unchanged, the rollback is intact.

k8s templates now exist per service in `k8s/prod/`, as bare comment-free manifests:
`hankha-<svc>-config.example.yaml` (the complete ConfigMap; `config.yaml` beside it is the
trimmed applied copy, and it is where the prose — including notify-console's Postgres GRANT
— still lives) and `hankha-<svc>-secret.example.yaml` (the Secret, placeholders only).
`cp` either to a name without `.example`, fill it in, apply. A filled `secret.yaml` or
`*-secret.yaml` is gitignored in all three.

⚠ `hankha-email-send/.env` has `WEB_BASE_URL=https://vendor.hankha.la` while the backend has
`http://localhost:3100`. Both are right for what they do, but the drift check compares
rendered templates byte for byte, so it reports all 28 as differing purely because every
link differs. Align them for that one run.

Secrets live in each project's gitignored `.env` (mode 600) — `hankha-email-send/.env`
holds a real Gmail app password. Do not copy those values into new files.

### Drills

Backend side, requires `NOTIFY_QUEUE=true` and a matching `NOTIFY_PAYLOAD_KEY`:

```bash
cd apps/hankha-backend && npx tsx scripts/notify-drill.ts status
```

Modes: `happy`, `redis-down [n]`, `whatsapp`, `relay`, `drain`, `metering`, `status`.
Worker side: `cd apps/hankha-email-send && npm run notify:publish`.

For WhatsApp use `WHATSAPP_PROVIDER=console` unless you specifically need a live session —
it skips the Chromium boot entirely.

## Never confirmed — check before trusting

These were flagged in the plan as blocking pre-flight items and could not be verified from
this laptop:

- **`maxmemory-policy noeviction` on the dev/prod Redis.** BullMQ requires it; any
  `allkeys-*` policy silently evicts queue state, which presents as messages vanishing
  with nothing in any log.
- **`appendonly yes`** so a restart doesn't drop in-flight jobs.
- **Whether `redis-secret-prod` is backed by a real, reachable Redis.** The manifests call
  it *vestigial* and `PRINT_DELIVERY_QUEUE` has never run in prod. This is the assumption
  most likely to be wrong.
- **Which SES tier the account is in** — sandbox is 1 msg/s and 200/day with pre-verified
  recipients only.
- **Whether `DATABASE_URL` carries pool parameters.** Nothing in the repo sets
  `connection_limit`, and the relay polls, so its connections are hot.
- **k8s probes on the backend are `tcpSocket`**, so `/healthz` and `/readyz` are never
  actually called. The new worker manifests use `httpGet`; the backend's should be
  corrected too.

## Known-broken, pre-existing, not mine

- `eslint` runs in neither repo — `hankha-email-send` has no `eslint.config.*`, and the
  backend fails with "typescript-eslint does not support TS 7.0".
- The backend's full Jest suite OOMs at 6GB under `--runInBand`; parallel workers fail
  outright with a ts-jest/TS-7 incompatibility.
- Backend tests need `NODE_OPTIONS=--experimental-vm-modules` (the `npm test` script sets
  it). A bare `npx jest` fails on `import.meta` in `src/config/logger.ts` — that is the
  invocation, not the code.

## Reference

- Architecture page: https://claude.ai/code/artifact/e0b49aa7-7659-46e7-a562-d086527650e3
- Original plan (historical — still names the pre-move paths):
  `~/.claude/plans/i-want-to-plan-typed-coral.md`
- Prisma migration: `20260906203000_notification_outbox`
