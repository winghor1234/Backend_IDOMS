import { EventEmitter } from 'node:events';
import { publishToBroker, startBroker } from './pg-broker';

/**
 * In-process real-time bus behind the per-user/per-org notification stream
 * (`GET /notifications/stream`).
 *
 * Delivery crosses replicas via Postgres `LISTEN/NOTIFY` (see `pg-broker.ts`). A Node
 * `EventEmitter` alone reaches only handlers registered in THIS process, so behind more than
 * one replica an event published on instance A never reached a client subscribed on
 * instance B.
 *
 * The emitter is still the local delivery mechanism: the broker's job is only to get an event
 * onto every replica's emitter. When the broker is down (or unconfigured, or the payload is
 * too large for NOTIFY) publishing falls back to emitting locally — degrading to exactly the
 * old single-process behaviour rather than dropping the event.
 *
 * Postgres delivers a NOTIFY back to the sending session too, so on the broker path the
 * publisher must NOT also emit locally, or every subscriber in this process sees it twice.
 *
 * The publish/subscribe surface below is the contract every caller depends on; keep it stable.
 */

const emitter = new EventEmitter();
// One SSE client adds exactly one listener per channel it follows. The EventEmitter default of
// 10 would warn once a handful of clients connect; lift the cap rather than leak a warning per
// connected screen.
emitter.setMaxListeners(0);

/**
 * One publish path for every channel.
 *
 * Broker first; a local emit only when the broker did not take it, because Postgres echoes a
 * NOTIFY back to the publishing session and doing both would double-deliver in this process.
 */
function publish(channel: string, event: unknown): void {
  if (publishToBroker(channel, event)) return;
  emitter.emit(channel, event);
}

/**
 * Re-emit an event that arrived from another replica onto this process's emitter.
 *
 * Started once from `server.ts`. Idempotent — a second call replaces the handler rather than
 * adding one, so a repeated start cannot double-deliver.
 */
export function startRealtimeBroker(): void {
  startBroker((channel, payload) => {
    try {
      emitter.emit(channel, JSON.parse(payload));
    } catch {
      /* a malformed payload is logged by the broker; dropping one event beats crashing */
    }
  });
}

/**
 * The general notification stream (`GET /notifications/stream`).
 *
 * The starter ships no event producers of its own, so the payload is deliberately loose:
 * `type` becomes the SSE `event:` name and the rest is whatever the producer sends. When a
 * feature starts emitting, narrow this into a discriminated union (one member per `type`) so
 * producers and the portal's stream client stay checked against the same shapes. Keep each
 * payload well under the pg NOTIFY cap that `pg-broker` silently falls back from.
 */
export interface NotifyEvent {
  type: string;
  [field: string]: unknown;
}

type NotifyHandler = (event: NotifyEvent) => void;

const notifyOrgChannel = (orgId: bigint | string): string => `notify:org:${orgId}`;
const notifyBranchChannel = (branchId: bigint | string): string => `notify:branch:${branchId}`;

/**
 * Publish to BOTH the org firehose and the branch channel (fire-and-forget, sync). An owner
 * subscribes to the org channel only; a branch-scoped member subscribes to each of their
 * allowed branch channels only — never the org channel — so no dedupe is needed on the
 * subscribe side and no cross-branch event can leak: the scope check is structural.
 */
export function emitNotifyEvent(args: {
  orgId: bigint;
  branchId: bigint | null;
  event: NotifyEvent;
}): void {
  publish(notifyOrgChannel(args.orgId), args.event);
  if (args.branchId != null) publish(notifyBranchChannel(args.branchId), args.event);
}

/** Subscribe to an org's full notification firehose (owners, and any caller with no branch scope). */
export function subscribeNotifyOrg(orgId: bigint, handler: NotifyHandler): () => void {
  const channel = notifyOrgChannel(orgId);
  emitter.on(channel, handler);
  return () => emitter.off(channel, handler);
}

/** Subscribe to one branch's notification events. */
export function subscribeNotifyBranch(branchId: bigint, handler: NotifyHandler): () => void {
  const channel = notifyBranchChannel(branchId);
  emitter.on(channel, handler);
  return () => emitter.off(channel, handler);
}
