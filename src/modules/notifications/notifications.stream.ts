import type { Request, Response } from 'express';
import { ensureAuthContext, getBranchScope, isSessionLive, resolveBranchWhere } from '@/access';
import { type NotifyEvent, subscribeNotifyBranch, subscribeNotifyOrg } from '@/infra/realtime/event-bus';
import type { NotificationStreamQuery } from './notification.schema';

/**
 * General notification stream (Server-Sent Events). The transport is a manual `fetch` +
 * `ReadableStream` client (not `EventSource`, so it can send `Authorization: Bearer`), branch
 * scope enforced BEFORE headers are sent, a heartbeat that re-checks session liveness, and
 * `Cache-Control: no-transform` / `X-Accel-Buffering: no` so neither the global `compression`
 * middleware nor a proxy buffers the stream.
 *
 * ⚠ The greeting is a COMMENT (`: ready`), not a `data:` event: the portal's SSE client
 * (`modules/realtime/notification-stream.ts`) reads the `data:` line and calls `onEvent(...)`
 * unconditionally — it never checks `event:`. A `data:` greeting would reach its event
 * handler on every connect/reconnect and surface as a spurious "Update received" toast.
 */

const HEARTBEAT_MS = 20_000;

export async function notificationStreamHandler(req: Request, res: Response): Promise<void> {
  const query = req.query as unknown as NotificationStreamQuery;

  // Enforce branch scope BEFORE opening the stream (throws 403 → normal JSON error, headers unsent).
  const scope = await getBranchScope(req);
  const resolved = resolveBranchWhere(query.branch_id, scope);
  const ctx = await ensureAuthContext(req);

  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  // A comment, not a `data:` event — see the file header.
  res.write(': ready\n\n');

  const send = (event: NotifyEvent): void => {
    res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
  };

  // `resolved` is a bigint (a single branch — either an owner who requested one, or a scoped
  // member whose requested branch is in their set), `{ in: bigint[] }` (a scoped member with
  // no branch requested — subscribe to every allowed branch), or `undefined` (an owner with no
  // branch requested — the org firehose). A scoped member with zero assigned branches
  // subscribes to nothing: the stream still opens and heartbeats, it just never delivers.
  const unsubscribers: Array<() => void> =
    typeof resolved === 'bigint'
      ? [subscribeNotifyBranch(resolved, send)]
      : resolved != null
        ? resolved.in.map((branchId) => subscribeNotifyBranch(branchId, send))
        : [subscribeNotifyOrg(ctx.organization.id, send)];

  // The route guard runs ONCE, at connect; a stream opened before the user signed out would
  // otherwise keep feeding it events for hours. The heartbeat is the natural place to re-ask
  // (a cached PK read, every 20s per connection) and hang up if the session is gone.
  const sid = req.auth?.sid ?? null;
  const heartbeat = setInterval(() => {
    void (async () => {
      if (sid != null && !(await isSessionLive(sid))) {
        res.end();
        return;
      }
      res.write(`: heartbeat ${Date.now()}\n\n`);
    })();
  }, HEARTBEAT_MS);

  // Resolve only when the client disconnects, so asyncHandler keeps the request alive meanwhile.
  await new Promise<void>((resolve) => {
    const teardown = (): void => {
      clearInterval(heartbeat);
      for (const unsubscribe of unsubscribers) unsubscribe();
      resolve();
    };
    req.on('close', teardown);
    res.on('close', teardown);
  });
}
