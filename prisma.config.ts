import 'dotenv/config';
import { defineConfig } from 'prisma/config';

// Use process.env (not env()) so `prisma generate` works in Docker/CI without
// DATABASE_URL. Migrate/db commands still require it at runtime.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    seed: 'tsx scripts/seed/dispatch.ts',
  },
  datasource: {
    url: process.env.DATABASE_URL,
    // Optional and normally unset: `migrate dev` creates and drops its own shadow DB. Set it
    // when the Postgres role can't CREATE DATABASE, and for `prisma migrate diff
    // --from-migrations`, which replays history into a shadow DB and (unlike v6) has no CLI
    // flag for one — `scripts/resolve-migration-checksums.sh` relies on that.
    shadowDatabaseUrl: process.env.SHADOW_DATABASE_URL,
  },
});
