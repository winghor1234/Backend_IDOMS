# NAFRI API

**Node · Express 5 · TypeScript · Prisma · PostgreSQL** — the backend for the NAFRI
multi-tenant platform. Serves the admin portal (`nafri-portal`) and the platform console over
`/api/v1`.

## Architecture

**Feature-based, "a module is a folder."** Each feature owns its
`routes → controller → service → repository → schema → types → test`. Dependencies point
inward, and nothing imports another feature's internals — features collaborate through
**services**.

| Layer | Does | Never touches |
|---|---|---|
| `routes` | URL → guards → controller | other features' internals |
| `controller` | HTTP only (read req, call service, shape res) | Prisma, repositories |
| `service` | business logic, orchestration | Express, Prisma directly |
| `repository` | data access — the only Prisma callers | Express, HTTP |

```
src/
  modules/          one folder per feature, mounted in api.ts
    auth · me · users · roles · branches · organizations · files · policies
    customers · departments · currencies · countries · languages · settings
    notifications · notify-history · audit · audit-logs · trash · translations
    usage · entitlements · platform-admin · system · health · root
  access/           portable auth library: JWT · RBAC · branch scope · ABAC policies
                    (see src/access/README.md)
  common/           middleware · errors · validation · utils · shared helpers
  config/           env.ts (Zod) · logger · cors · swagger · permissions catalog
  infra/            prisma client + base repository · mail · notify (outbox + queue) · redis
                    · realtime · storage (local | s3/R2) · images · clock
  workers/email/    the email worker — a second entrypoint of the same image
  api.ts            /api/v1 router · app.ts  Express wiring · server.ts  bootstrap
prisma/             schema.prisma · migrations/
scripts/seed/       dev/ · uat/ · prod/ · shared/
```

## Quick start

**Prerequisites:** Node ≥ 22, and a local PostgreSQL 16.

```bash
npm install
cp .env.example .env          # then set JWT_SECRET (≥32 chars) and point DATABASE_URL at your database
npm run docker:up             # optional: Redis + MailHog (notify queue, mail testing)
npx prisma migrate dev        # create tables (first run also generates the client)
npm run prisma:seed:dev       # permission catalog, system roles, demo orgs
npm run dev                   # API on http://localhost:8080  (docs at /docs)
```

Smoke test: `curl localhost:8080/healthz` → `{"status":"ok",…}`.
Log in with a seeded demo user (`owner@demo.test` / `Password123`).

**Local services.** `docker-compose.yml` runs **Redis** (the notify queue) and **MailHog**
(catches outbound mail; UI on http://localhost:8026). The API itself always runs on the host
(`npm run dev` / `npm start`); to build or ship an API image, use
[`docker/Dockerfile`](docker/Dockerfile) directly. A PostgreSQL service is included but
commented out — enable it, or point `DATABASE_URL` at a database you already run; nothing else
in the app depends on the container. If you enable it, note that it publishes **5433, not
5432**, on purpose: a natively-installed Postgres bound to `127.0.0.1:5432` silently wins that
port on loopback, so `localhost:5432` would reach _your_ server instead of the container and
you'd migrate and seed the wrong database with no error to show for it.

> This repo has **real migrations**. Use `prisma migrate dev` — never `prisma db push`,
> which drifts the schema and makes the next `migrate dev` offer to drop the database.
>
> `prisma:migrate` (= `migrate dev`) and `prisma:reset` are **local-only**:
> `scripts/require-local-db.mjs` refuses any non-localhost `DATABASE_URL`, because `migrate dev`
> answers schema drift with a *reset* prompt. Production — and any other remote database — gets
> `DATABASE_URL="…" npm run prisma:deploy` (= `migrate deploy`: applies pending migrations, never
> resets; the same command `docker/entrypoint.sh` runs on boot). Keep the prod URL out of `.env`.

## Scripts

| Script | What |
|---|---|
| `dev` / `build` / `start` | hot reload (tsx) · `tsc` + `tsc-alias` → `dist` · run compiled |
| `start:email-worker` / `dev:email-worker` | the email worker (needs `REDIS_URL`) — compiled · hot reload |
| `test` / `test:cov` | Jest — unit always, integration when `RUN_INTEGRATION=1` |
| `typecheck` / `lint` / `format` | `tsc --noEmit` · ESLint · Prettier |
| `prisma:migrate` / `:deploy` / `:studio` / `:reset` | migrate dev (local only) · deploy (prod) · GUI · reset (local only) |
| `prisma:seed:dev\|uat\|prod` | environment-specific seed |
| `docker:up\|down` | start / stop the local Redis + MailHog containers |

Run tests via `npm test` (it sets `NODE_OPTIONS=--experimental-vm-modules`); a bare
`npx jest` fails with a misleading parse error.

**Seeding** — all environments share the permission catalog and system roles from
[`src/config/permissions.ts`](src/config/permissions.ts). `dev` adds demo users, orgs,
branches and sample data; `uat` adds one QA org; `prod` seeds catalog + roles only.
Everything upserts, so re-running is safe.

## Configuration

All env is declared, coerced and **validated at boot** in
[`src/config/env.ts`](src/config/env.ts); nothing else reads `process.env`. A bad config
fails fast. See [`.env.example`](.env.example) for the full list. Key ones:

- `JWT_SECRET` (≥ 32 chars, HS256) · `DATABASE_URL`
- `ALLOWED_ORIGINS` (JSON array or CSV; never `*` in prod) · `STORAGE_DRIVER` (`local|s3`)
- `ACCESS_TOKEN_EXPIRE_MINUTES=15`, `REFRESH_TOKEN_EXPIRE_DAYS=7`, `RESET_TOKEN_EXPIRE_HOURS=12`
- Branding: `APP_NAME` (default `NAFRI API`) titles the Swagger docs and the health payload;
  `WEBAUTHN_RP_NAME` (default `NAFRI`) is the name browsers show in the passkey prompt. The
  passkey relying-party **id** (`WEBAUTHN_RP_ID`) is a domain and is a separate decision — a
  passkey is bound to it, so changing it orphans every registered passkey.

## API contract

The front-ends consume this verbatim — changing any of it is a breaking change.

- **Base path** `/api/v1`. Success = **raw payloads** (no envelope). Errors =
  **`{ detail, code }`** (`detail` is a string, or an issue array for 422). A small allowlist
  of codes (`DETAIL_BEARING` in [`errorHandler.ts`](src/common/middleware/errorHandler.ts)) also
  carries a structured `meta` object; every other error's `details` are dropped on purpose, so
  don't design a client flow around structured payloads for a code that isn't listed there.
- **Tokens** (HS256): access `{sub, org_id?, type:"access"}` 15m · refresh
  `{sub, session_id, type:"refresh"}` 7d · reset `{sub, type:"reset"}` 1h.
- **Refresh is stateful** — a `Session` row per login; the refresh token carries its
  `session_id`, and refresh validates the session (not revoked/expired, user ACTIVE).
  Revocable via logout, logout-all, password reset. Delivered as an httpOnly, Secure (prod),
  SameSite=strict cookie `refresh_token` scoped to `/api/v1/auth`; read cookie-first,
  body-fallback.
- **Client identification** — the SPAs send `X-Client-App` (the portal sends `nafri-portal`).
  Only ids in `CLIENT_APPS` ([`request-meta.ts`](src/common/utils/request-meta.ts)) are stored;
  an unknown value is dropped and the session stays unlabelled for good, so a new app must be
  added there (and to `CLIENT_APP_LABELS`) and deployed **before** the client that sends it.
  The pre-rename `hankha-*` ids stay in both lists because historical session rows carry them.
- **`GET /api/v1/me`** — one-call bootstrap returning
  `{ user, organization, role, permissions[], branches[], default_branch_id, policies[], entitlements{modules,features,limits,usage} }`.
- **Authorization** — `authGuard → requirePermission('{module}.{action}')`, layering RBAC
  (role's permission codes in the token's `org_id`), branch scope (non-owners see only
  assigned branches), and stored ABAC policies where DENY wins. See
  [`src/access/README.md`](src/access/README.md).

## Adding things

**A module** — create `src/modules/<feature>/<feature>.{routes,controller,service,repository,schema,types,test}.ts`,
extend `BaseRepository` (soft-delete + timestamps, transaction-aware), keep the controller
HTTP-only (`asyncHandler` + `throw` `AppError`s), then mount it with one `use()` line in
[`src/api.ts`](src/api.ts):

```ts
router.post('/things',
  authGuard, requirePermission('modules.customers'),
  validate({ body: createThingSchema }), asyncHandler(thingController.create));
```

**A permission or role** — both live in [`src/config/permissions.ts`](src/config/permissions.ts).
The catalog is explicit: add a code to `PLATFORM_CODES` (`platform.{resource}.{action}`) or
`MODULES_CODES` (`modules.{name}`). `MODULE_CODES` and `MODULE_ACTIONS` (`view`, `create`,
`update`, `delete`, `manage`, `reports`) are the generator for `{module}.{action}` codes; it is
kept as an extension point and `MODULE_CODES` is empty today, so nothing gates on it. Role → a
`RoleSeed` in `SYSTEM_ROLES`. **Re-seed after any change**, or the new codes won't exist in the
database.

## Testing

- **Unit** — service logic against a mocked repository, no infra. Runs anywhere.
- **Integration** ([`tests/`](tests/)) — Supertest against the real app + test DB,
  exercising auth → RBAC → feature end-to-end. Gated on `RUN_INTEGRATION=1` plus a
  reachable Postgres (CI sets it after provisioning). Point them at a throwaway database,
  never at data you care about.

## Operational notes

- Single process by default — no worker, no Redis. Email (invites, password resets) is sent
  **inline** via [`src/infra/mail`](src/infra/mail) (pluggable provider; `console` in dev).
  Set `NOTIFY_QUEUE=true` (needs `REDIS_URL` and `NOTIFY_PAYLOAD_KEY`) to publish to an
  outbox and queue instead, and run the email worker (`npm run start:email-worker`)
  alongside the API — see [`docs/notify/README.md`](docs/notify/README.md).
- Rate-limit store is **in-memory / per-instance** — swap it before scaling past one
  web instance.
- `/metrics` and a request histogram are live; OpenTelemetry hooks are in place but unused.
- Realtime events fan out across API replicas over a Postgres `LISTEN`/`NOTIFY` channel
  (`nafri_realtime`). During a rolling deploy from a build that still used the old
  `hankha_realtime` channel, replicas on different builds do not hear each other until the
  rollout finishes.
- No money amounts are stored today — only the organization's currencies (`OrgCurrency`:
  `minor_units`, `rate_to_base`). If you add amounts, store integers in the currency's minor
  units rather than floats, and never hard-code `/100` or `*100`.
