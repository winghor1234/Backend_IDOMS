import { Router } from 'express';
import { asyncHandler } from '@/common/utils/asyncHandler';
import { authGuard, validate } from '@/common/middleware';
import { notificationsController } from '@/modules/notifications/notifications.controller';
import { requireNotificationsAccess } from '@/modules/notifications/require-notifications-access';
import {
  listNotificationsQuery,
  notificationIdParam,
  notificationStreamQuery,
} from '@/modules/notifications/notification.schema';
import { notificationStreamHandler } from '@/modules/notifications/notifications.stream';

/**
 * Mounted at /api/v1/notifications. The signed-in user's personal inbox: list returns the
 * whole inbox newest-first (the client derives unread counts), and the two write routes
 * flip `read_at`. Ownership is enforced in the service, scoped to (org, user) — org is
 * nullable throughout so platform staff (whose tokens carry no org) get their own
 * org-less inbox instead of a 400. See `requireNotificationsAccess` for the access gate.
 *
 * `/read-all` is a single-segment path so it never collides with the two-segment
 * `/:id/read`; it is registered first anyway to match the specific-before-param convention.
 *
 * `/stream` is the SSE endpoint (`text/event-stream`); the rest are plain JSON. It shares
 * `platform.notifications.read` with the list route rather than a dedicated code — the stream
 * is the realtime half of the same inbox, and a code that only ever varies together with
 * `.read` is not a permission, it's noise.
 */
export const notificationsRoutes = Router();

notificationsRoutes.get(
  '/',
  authGuard,
  requireNotificationsAccess('platform.notifications.read'),
  validate({ query: listNotificationsQuery }),
  asyncHandler(notificationsController.list),
);

notificationsRoutes.get(
  '/stream',
  authGuard,
  requireNotificationsAccess('platform.notifications.read'),
  validate({ query: notificationStreamQuery }),
  asyncHandler(notificationStreamHandler),
);

notificationsRoutes.post(
  '/read-all',
  authGuard,
  requireNotificationsAccess('platform.notifications.read'),
  asyncHandler(notificationsController.markAllRead),
);

notificationsRoutes.post(
  '/:id/read',
  authGuard,
  requireNotificationsAccess('platform.notifications.read'),
  validate({ params: notificationIdParam }),
  asyncHandler(notificationsController.markRead),
);
