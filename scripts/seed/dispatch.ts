/**
 * Entry point for the generic `prisma db seed` / `prisma migrate reset` commands.
 * Dispatches on NODE_ENV so a bare seed command can't silently run demo-data
 * seeding against a non-dev database. Explicit `prisma:seed:{dev,uat,prod}` npm
 * scripts bypass this and remain the recommended way to seed intentionally.
 */
export {};

const env = process.env.NODE_ENV;
const target = env === 'production' ? './prod/seed' : env === 'test' || env === 'uat' ? './uat/seed' : './dev/seed';
await import(target);
