/**
 * End-to-end drill for the notification outbox.
 *
 * Exercises the REAL producer path — `notify.email` → `resolveLocale` → `publishNotification`
 * → seal → outbox insert → enqueue — plus the relay and the results worker, against a running
 * email worker (`npm run dev:email-worker`, or `start:email-worker` against a build).
 *
 *   npx tsx scripts/notify-drill.ts happy        # publish one, watch it reach SENT
 *   npx tsx scripts/notify-drill.ts redis-down 5 # publish N with Redis down, then sweep
 *   npx tsx scripts/notify-drill.ts status       # show the outbox
 *
 * Requires NOTIFY_QUEUE=true and a NOTIFY_PAYLOAD_KEY matching the worker's.
 */
import { prisma } from '@/infra/prisma/client';
import { getRedis, isRedisHealthy } from '@/infra/redis/client';
import { sendPasswordReset } from '@/infra/notify/notify.email';
import { sendWhatsAppText } from '@/infra/notify/notify.whatsapp';
import { sweepOutbox, startNotifyRelay, stopNotifyRelay } from '@/infra/notify/notify.relay';
import { startNotifyResultsWorker, stopNotifyResultsWorker } from '@/infra/notify/notify.results.worker';
import { closeNotifyQueues } from '@/infra/notify/notify.queue';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The producer connection is lazy; give it a moment to come up before publishing. */
async function waitForReady(timeoutMs: number): Promise<boolean> {
  getRedis();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (isRedisHealthy()) return true;
    await sleep(100);
  }
  return false;
}

async function status(messageIds?: string[]) {
  const rows = await prisma.notificationOutbox.findMany({
    where: messageIds ? { message_id: { in: messageIds } } : {},
    orderBy: { id: 'desc' },
    take: 20,
    select: { message_id: true, type: true, status: true, attempts: true, last_error: true },
  });
  const byStatus = rows.reduce<Record<string, number>>((acc, r) => {
    acc[r.status] = (acc[r.status] ?? 0) + 1;
    return acc;
  }, {});
  console.table(rows.map((r) => ({ ...r, message_id: r.message_id.slice(0, 8) })));
  console.log('  totals:', byStatus);
  return rows;
}

async function publish(n: number): Promise<string[]> {
  const ids: string[] = [];
  for (let i = 0; i < n; i += 1) {
    const result = await sendPasswordReset({
      to: `drill+${Date.now()}-${i}@example.test`,
      resetUrl: `http://localhost:3100/reset?token=drill-${i}`,
      expiresAt: new Date(Date.now() + 3_600_000),
      // DRILL_LOCALES lets one run prove every catalogue reaches the inbox translated.
      locale: (process.env.DRILL_LOCALES ?? 'en').split(',')[i % (process.env.DRILL_LOCALES ?? 'en').split(',').length],
    });
    const messageId = 'messageId' in result ? result.messageId : '(inline)';
    const enqueued = 'enqueued' in result ? result.enqueued : true;
    ids.push(messageId);
    console.log(`  published ${messageId.slice(0, 8)}  enqueued=${enqueued}`);
  }
  return ids;
}

/** Poll until every row is terminal, or give up. */
async function waitForTerminal(ids: string[], timeoutMs = 30_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const pending = await prisma.notificationOutbox.count({
      where: { message_id: { in: ids }, status: { notIn: ['SENT', 'FAILED'] } },
    });
    if (pending === 0) return true;
    await sleep(500);
  }
  return false;
}

async function main() {
  const [mode, countRaw] = process.argv.slice(2);
  const count = Number.parseInt(countRaw ?? '1', 10) || 1;

  if (mode === 'whatsapp') {
    startNotifyResultsWorker();
    // The producer connection is lazy; publishing before it is up means every enqueue is
    // swallowed and the rows wait for the relay instead. Correct behaviour, wrong drill.
    await waitForReady(5_000);
    console.log(`\n── publishing ${count} WhatsApp message(s) ──`);
    const ids: string[] = [];
    for (let i = 0; i < count; i += 1) {
      const r = await sendWhatsAppText({
        to: `+85620000000${i}`,
        text: `drill message ${i} — the pipe, not the product`,
        locale: 'en',
      });
      ids.push(r.messageId);
      console.log(`  published ${r.messageId.slice(0, 8)}  enqueued=${r.enqueued}`);
    }
    const done = await waitForTerminal(ids);
    console.log(done ? '\n✅ all terminal' : '\n❌ timed out');
    await status(ids);
    process.exitCode = done ? 0 : 1;
    return;
  }

  if (mode === 'relay') {
    // The REAL loop, not a hand-driven sweep: `startNotifyRelay` on its own adaptive timer,
    // exactly as `server.ts` starts it.
    startNotifyResultsWorker();
    startNotifyRelay();
    const seconds = count;
    const before = await prisma.notificationOutbox.count({ where: { status: 'PENDING' } });
    console.log(`\n── running the relay for ${seconds}s (PENDING: ${before}) ──`);
    await sleep(seconds * 1_000);
    const after = await prisma.notificationOutbox.count({ where: { status: 'PENDING' } });
    console.log(`  PENDING: ${before} → ${after}`);
    stopNotifyRelay();
    await status();
    process.exitCode = after <= before ? 0 : 1;
    return;
  }

  if (mode === 'drain') {
    // Drill 1's second half: the backend died between "provider accepted" and "outbox closed".
    // `notify-results` held the outcomes on Redis the whole time, so simply coming back is the
    // entire recovery — no replay, no human, no lost row.
    const seconds = count;
    startNotifyResultsWorker();
    console.log(`\n── consuming notify-results for ${seconds}s ──`);
    const before = await prisma.notificationOutbox.count({ where: { status: 'PUBLISHED' } });
    await sleep(seconds * 1_000);
    const after = await prisma.notificationOutbox.count({ where: { status: 'PUBLISHED' } });
    console.log(`  PUBLISHED rows: ${before} → ${after}`);
    await status();
    process.exitCode = after < before ? 0 : 1;
    return;
  }

  if (mode === 'status') {
    await status();
    return;
  }

  startNotifyResultsWorker();

  if (mode === 'happy') {
    await waitForReady(5_000);
    console.log(`\n── publishing ${count} ──`);
    const ids = await publish(count);
    console.log('\n── waiting for the worker ──');
    const done = await waitForTerminal(ids);
    console.log(done ? '\n✅ all terminal' : '\n❌ timed out');
    await status(ids);
    process.exitCode = done ? 0 : 1;
    return;
  }

  if (mode === 'redis-down') {
    console.log(`\n── publishing ${count} (Redis expected DOWN) ──`);
    const ids = await publish(count);
    console.log('\n── outbox right after publish ──');
    const rows = await status(ids);
    const allPending = rows.every((r) => r.status === 'PENDING');
    console.log(allPending ? '  ✅ all PENDING — nothing lost' : '  ❌ expected all PENDING');

    console.log('\n── now start Redis; sweeping every 2s ──');
    for (let i = 0; i < 30; i += 1) {
      const { published } = await sweepOutbox();
      if (published > 0) console.log(`  relay published ${published}`);
      const remaining = await prisma.notificationOutbox.count({
        where: { message_id: { in: ids }, status: { notIn: ['SENT', 'FAILED'] } },
      });
      if (remaining === 0) break;
      await sleep(2_000);
    }
    const done = await waitForTerminal(ids, 10_000);
    console.log(done ? '\n✅ backlog drained with no human action' : '\n❌ backlog stuck');
    await status(ids);
    process.exitCode = done ? 0 : 1;
    return;
  }

  console.error('usage: notify-drill.ts happy|redis-down|whatsapp|relay|drain|status [count]');
  process.exitCode = 2;
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await stopNotifyResultsWorker();
    await closeNotifyQueues();
    await prisma.$disconnect();
  });
