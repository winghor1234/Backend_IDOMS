/**
 * The one human-readable label for a user: name, else username, else email, else `#id`.
 *
 * Replaces the `name ?? email` fallback scattered through presenters and audit snapshots. Once
 * email became optional, a staff member with a username and no name would otherwise surface as
 * `null` — a blank user on a report, an anonymous row in the activity feed.
 */
export interface UserLabelSource {
  id?: bigint | number | string | null;
  name?: string | null;
  username?: string | null;
  email?: string | null;
}

export function userLabel(u: UserLabelSource | null | undefined): string {
  if (!u) return '';
  const name = u.name?.trim();
  if (name) return name;
  if (u.username) return u.username;
  if (u.email) return u.email;
  return u.id != null ? `#${u.id}` : '';
}
