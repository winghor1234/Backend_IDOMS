import { Client } from 'pg';
import { env } from '@/config/env';
import { logger } from '@/config/logger';

/**
 * Cross-replica delivery for the realtime bus, over Postgres `LISTEN/NOTIFY`.
 *
 * Exists because the in-process `EventEmitter` reaches only handlers in THIS process. Behind
 * more than one replica (with no session affinity) an event published on replica A never
 * reaches an SSE client subscribed on replica B, so roughly half of every org's notifications
 * would be dropped.
 *
 * Postgres rather than Redis because Postgres is already a dependency and the realtime path
 * should not need a second broker (Redis is optional here — it backs the notify queue only).
 *
 * Prisma exposes no way to hold a connection in LISTEN mode, hence a dedicated `pg` client.
 * One per replica, shared by every channel.
 */

/** Postgres caps a NOTIFY payload at 8000 bytes. Stay under it with room for the channel. */
const MAX_PAYLOAD_BYTES = 7800;
const RECONNECT_BASE_MS = 1000;
const RECONNECT_MAX_MS = 30_000;

type PayloadHandler = (channel: string, payload: string) => void;

let client: Client | null = null;
let connected = false;
let stopping = false;
let attempts = 0;
let onPayload: PayloadHandler = () => undefined;
const channels = new Set<string>();

export function isBrokerConnected(): boolean {
  return connected;
}

/**
 * A Postgres identifier for one logical channel.
 *
 * The bus's own channel names carry ids (`notify:branch:42`), which are neither valid identifiers
 * nor bounded by Postgres's 63-byte limit. So every logical channel is multiplexed over ONE
 * physical channel per family, and the specific name travels inside the payload.
 */
export const PG_CHANNEL = 'nafri_realtime';

function backoffMs(): number {
  const base = Math.min(RECONNECT_BASE_MS * 2 ** attempts, RECONNECT_MAX_MS);
  // Jittered: a rolling deploy restarts every replica at once, and unjittered reconnects
  // would stampede the database in lock-step.
  return Math.round(base * (0.5 + Math.random() * 0.5));
}

async function connect(): Promise<void> {
  if (stopping) return;
  const next = new Client({ connectionString: env.DATABASE_URL });

  next.on('notification', (msg) => {
    if (!msg.payload) return;
    try {
      const { channel, data } = JSON.parse(msg.payload) as { channel: string; data: unknown };
      onPayload(channel, JSON.stringify(data));
    } catch (err) {
      logger.warn({ err }, 'realtime: unparseable NOTIFY payload');
    }
  });

  next.on('error', (err) => {
    // Fires for a dropped connection as well as a query error. Either way this client is done;
    // mark the broker down so publishers fall back to local delivery rather than dropping.
    logger.warn({ err }, 'realtime: broker connection error');
    connected = false;
    void reconnect();
  });

  await next.connect();
  await next.query(`LISTEN ${PG_CHANNEL}`);
  client = next;
  connected = true;
  attempts = 0;
  logger.info('realtime: LISTEN/NOTIFY broker connected');
}

async function reconnect(): Promise<void> {
  if (stopping || connected) return;
  const wait = backoffMs();
  attempts += 1;
  await new Promise((r) => setTimeout(r, wait));
  if (stopping) return;
  try {
    await connect();
  } catch (err) {
    logger.warn({ err }, 'realtime: broker reconnect failed');
    void reconnect();
  }
}

/**
 * Start the broker. Never throws: a bus that cannot reach Postgres must degrade to
 * single-process delivery, which is exactly today's behaviour, rather than stop the server.
 */
export function startBroker(handler: PayloadHandler): void {
  if (env.REALTIME_BROKER !== 'postgres') {
    logger.info('realtime: broker disabled (REALTIME_BROKER=memory) — single-process delivery');
    return;
  }
  onPayload = handler;
  connect().catch((err) => {
    logger.warn({ err }, 'realtime: broker failed to start — falling back to in-process delivery');
    void reconnect();
  });
}

export async function stopBroker(): Promise<void> {
  stopping = true;
  connected = false;
  const c = client;
  client = null;
  if (c) await c.end().catch(() => undefined);
}

/**
 * Fan one event out to every replica.
 *
 * Returns false when the caller must deliver locally instead — the broker is down, or the
 * payload is too large for NOTIFY. Returning a boolean rather than throwing keeps the
 * publish surface fire-and-forget, which is what every caller already assumes.
 *
 * Postgres delivers a NOTIFY to the sending session too, so the publisher must NOT also emit
 * locally on success or every subscriber in this process sees the event twice.
 */
export function publishToBroker(channel: string, data: unknown): boolean {
  if (!connected || !client) return false;
  const payload = JSON.stringify({ channel, data });
  if (Buffer.byteLength(payload) > MAX_PAYLOAD_BYTES) {
    logger.warn({ channel, bytes: Buffer.byteLength(payload) }, 'realtime: payload too large for NOTIFY');
    return false;
  }
  // Parameterised: a channel name or payload built from user data would otherwise be an
  // injection point into a statement that runs on every event.
  client.query('SELECT pg_notify($1, $2)', [PG_CHANNEL, payload]).catch((err) => {
    logger.warn({ err, channel }, 'realtime: NOTIFY failed');
  });
  return true;
}

/** Register interest in a logical channel. Kept for symmetry and future per-channel LISTENs. */
export function trackChannel(channel: string): void {
  channels.add(channel);
}
