import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * Ground-truth check for the dev seed: counts every model the seed populates and fails
 * (exit 1) if any has fewer than its threshold (MIN_ROWS, or a documented cap). Run after
 * `npm run prisma:seed:dev`:
 *
 *   npx tsx scripts/seed/dev/verify-counts.ts
 *
 * Models the seed deliberately leaves empty are not listed: WebAuthn credentials/challenges,
 * the notification outbox and attempts, the platform notify config and WhatsApp destinations,
 * and entity translations (the translatable-entity registry is empty in this starter).
 */
const MIN_ROWS = 20;

/** Models whose real-world domain is smaller than MIN_ROWS — a documented, legitimate cap. */
const CAP_OVERRIDES: Record<string, number> = {};

const adapter = new PrismaPg({ connectionString: process.env.DATABASE_URL });
const prisma = new PrismaClient({ adapter });

const counters: [string, () => Promise<number>][] = [
  // Platform core
  ['User', () => prisma.user.count()],
  ['Session', () => prisma.session.count()],
  ['Organization', () => prisma.organization.count()],
  ['OrganizationMember', () => prisma.organizationMember.count()],
  ['Permission', () => prisma.permission.count()],
  ['Role', () => prisma.role.count()],
  ['RolePermission', () => prisma.rolePermission.count()],
  ['Policy', () => prisma.policy.count()],
  ['File', () => prisma.file.count()],
  // Settings, notifications, audit, keys
  ['Notification', () => prisma.notification.count()],
  ['NotificationPreference', () => prisma.notificationPreference.count()],
  ['AuditLog', () => prisma.auditLog.count()],
  ['ApiKey', () => prisma.apiKey.count()],
  ['MfaRecoveryCode', () => prisma.mfaRecoveryCode.count()],
];

async function main(): Promise<void> {
  console.log(`Verifying every model has ≥ ${MIN_ROWS} rows (${counters.length} models; documented caps apply)…\n`);
  const failures: string[] = [];

  for (const [name, count] of counters) {
    const n = await count();
    const min = CAP_OVERRIDES[name] ?? MIN_ROWS;
    const ok = n >= min;
    if (!ok) failures.push(`${name} = ${n} (min ${min})`);
    const capNote = CAP_OVERRIDES[name] !== undefined ? ` (cap ${min})` : '';
    console.log(`  ${ok ? '✓' : '✗'} ${name.padEnd(42)} ${n}${capNote}`);
  }

  console.log(`\n${counters.length} models checked.`);
  if (failures.length > 0) {
    console.error(`\n✗ ${failures.length} model(s) below threshold:\n  ${failures.join('\n  ')}`);
    process.exit(1);
  }
  console.log(`✓ All ${counters.length} models meet their row threshold (≥ ${MIN_ROWS}, or documented cap).`);
}

main()
  .catch((err) => {
    console.error('Verify failed:', err);
    process.exit(1);
  })
  .finally(() => void prisma.$disconnect());
