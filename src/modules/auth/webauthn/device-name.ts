import type { RequestMeta } from '@/common/utils/request-meta';

/** Postgres column bound — `device_name String @db.VarChar(64)`. */
export const DEVICE_NAME_MAX = 64;

/**
 * Label for a newly enrolled passkey when the client didn't supply one.
 *
 * Built from the already-parsed request metadata rather than re-reading the User-Agent:
 * `requestMeta` has done that work for the sessions list, and a second parser here would
 * be a second thing to keep in step. `deviceLabel` is the same "Chrome 141 on macOS 15"
 * string a user already recognizes from "Active sessions", which is the point — the two
 * lists describe the same devices and should name them the same way.
 */
export function defaultDeviceName(meta: RequestMeta): string {
  const label = meta.deviceLabel?.trim() || [meta.browserName, meta.osName].filter(Boolean).join(' on ').trim();
  return clampDeviceName(label || 'Unknown device');
}

/** Trim to the column bound. Callers pass user input, so this is not optional. */
export function clampDeviceName(name: string): string {
  const trimmed = name.trim();
  return trimmed.length > DEVICE_NAME_MAX ? trimmed.slice(0, DEVICE_NAME_MAX) : trimmed;
}
