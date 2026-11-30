#!/usr/bin/env node
// Refuses to let `prisma migrate dev` / `prisma migrate reset` run against anything but a
// local Postgres. Both can DROP the database they point at — `migrate dev` offers a reset
// whenever it sees drift — so a `.env` that happens to hold the production URL turns a
// routine `npm run prisma:migrate` into a data-loss prompt. That is exactly what happened on
// 2026-09-18 against 192.168.61.43/hankha_schema (Ctrl-C saved it).
//
// `prisma migrate deploy` (`prisma:deploy`) is deliberately NOT guarded: it only applies
// pending migrations, never resets, and is the production path — `docker/entrypoint.sh`
// runs it on boot.
//
// Usage (package.json):  node scripts/require-local-db.mjs && prisma migrate dev
// Override on purpose:   ALLOW_REMOTE_MIGRATE_DEV=1 npm run prisma:migrate
import { config } from 'dotenv';

// Same file prisma.config.ts reads. dotenv never overrides an already-exported variable, so an
// inline `DATABASE_URL=… npm run prisma:migrate` is judged on the inline value, like Prisma does.
config({ quiet: true });

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

const raw = process.env.DATABASE_URL;
if (!raw) {
  console.error('require-local-db: DATABASE_URL is not set (see .env.example).');
  process.exit(1);
}

let url;
try {
  url = new URL(raw);
} catch {
  console.error('require-local-db: DATABASE_URL is not a valid URL.');
  process.exit(1);
}

const host = url.hostname;
const database = url.pathname.replace(/^\//, '') || '(none)';

if (LOCAL_HOSTS.has(host)) process.exit(0);

if (process.env.ALLOW_REMOTE_MIGRATE_DEV === '1') {
  console.warn(`require-local-db: ALLOW_REMOTE_MIGRATE_DEV=1 — running against ${host}/${database}.`);
  process.exit(0);
}

console.error(
  [
    `require-local-db: refusing — DATABASE_URL points at ${host}/${database}, not localhost.`,
    '',
    '  `prisma migrate dev` / `migrate reset` can DROP that database (migrate dev answers drift',
    '  with a reset prompt). For a remote or production database use',
    '',
    '      DATABASE_URL="postgresql://…" npm run prisma:deploy',
    '',
    '  which only applies pending migrations and never resets. To run migrate dev remotely on',
    '  purpose: ALLOW_REMOTE_MIGRATE_DEV=1 npm run prisma:migrate',
  ].join('\n'),
);
process.exit(1);
