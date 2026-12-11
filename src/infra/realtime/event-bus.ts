import { EventEmitter } from 'node:events';
import { publishToBroker, startBroker } from './pg-broker';


const emitter = new EventEmitter();
// One SSE client adds exactly one listener per channel it follows. The EventEmitter default of
// 10 would warn once a handful of clients connect; lift the cap rather than leak a warning per
// connected screen.
emitter.setMaxListeners(0);


function publish(channel: string, event: unknown): void {
  if (publishToBroker(channel, event)) return;
  emitter.emit(channel, event);
}


export function startRealtimeBroker(): void {
  startBroker((channel, payload) => {
    try {
      emitter.emit(channel, JSON.parse(payload));
    } catch {
      /* a malformed payload is logged by the broker; dropping one event beats crashing */
    }
  });
}


export interface NotifyEvent {
  type: string;
  [field: string]: unknown;
}

type NotifyHandler = (event: NotifyEvent) => void;

const notifyOrgChannel = (orgId: bigint | string): string => `notify:org:${orgId}`;
const notifyBranchChannel = (branchId: bigint | string): string => `notify:branch:${branchId}`;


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
