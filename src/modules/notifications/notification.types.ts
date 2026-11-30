/**
 * The notification shape returned by the notifications feature. A superset of the admin
 * portal's `PlatformNotification` (id / type / title / body / read_at / created_at) plus
 * `link`. `read_at === null` means unread — the client derives its read/unread counts
 * from the returned list, so the list route returns the user's whole inbox by default.
 */
export interface NotificationView {
  id: bigint;
  type: string;
  title: string;
  body: string | null;
  link: string | null;
  read_at: string | null;
  created_at: string;
}
