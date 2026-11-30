import { randomUUID } from 'node:crypto';

/** What the caller hands the adapter (multer wrote the bytes to `tmpPath`). */
export interface StorageSaveInput {
  tmpPath: string;
  originalName: string;
  contentType: string;
  size: number;
  /** Logical prefix, e.g. `org/<id>`; the adapter adds date + uuid segments. */
  keyPrefix?: string;
  /**
   * Explicit, fully-formed storage key. When set, the adapter stores the object under
   * exactly this key instead of deriving one via `buildStorageKey` (which injects a
   * date + random UUID). Used by the dev seed so image objects have deterministic keys
   * and re-runs neither duplicate the object nor the File row. Ignored by normal
   * uploads, which omit it and get a collision-free generated key.
   */
  key?: string;
  /**
   * Who this object belongs to, for usage metering. OPTIONAL, and deliberately so: every
   * existing caller predates metering and must keep compiling. When absent the meter falls
   * back to parsing `org/<id>` out of `keyPrefix`, which `buildStorageKey` already builds —
   * pass it explicitly when you have it, since the fallback is a convention, not a contract.
   */
  organizationId?: bigint;
  /** Branch that owns the object, when one does. Storage is otherwise an org-level fact. */
  branchId?: bigint;
}

/** Normalized metadata returned by every adapter, persisted to the File table. */
export interface StoredObject {
  bucket: string;
  key: string;
  url: string;
  filename: string;
  contentType: string;
  size: number;
}

/**
 * Pluggable storage. Swapping local ⇄ S3 is a one-line env change; nothing in the
 * files feature knows which backend it's talking to.
 */
export interface StorageAdapter {
  readonly driver: 'local' | 's3';
  save(input: StorageSaveInput): Promise<StoredObject>;
  delete(key: string): Promise<void>;
  getUrl(key: string): Promise<string>;
  /**
   * Is the object actually in the store?
   *
   * `getUrl` answers for any key at all — it only formats a string — so nothing else here can
   * tell a live object from a dangling reference. The dev seed needs that distinction: it treats
   * "a `File` row with this key exists" as "the bytes exist", which stops being true the moment
   * STORAGE_DRIVER changes, because the rows written against the old driver survive the swap.
   * Without this the re-seed reports `N reused`, writes nothing, and leaves every image a 404.
   */
  exists(key: string): Promise<boolean>;
}

/** Strip path separators / control chars so an upload name can't traverse dirs. */
export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return (
    base
      .replace(/[^\w.\- ]+/g, '_')
      .replace(/\s+/g, '_')
      .replace(/_{2,}/g, '_')
      .slice(0, 200) || 'file'
  );
}

/** `org/<id>/2026/07/<uuid>-name.png` — collision-free, sortable, sanitized. */
export function buildStorageKey(originalName: string, keyPrefix?: string): string {
  const now = new Date();
  const yyyy = now.getUTCFullYear();
  const mm = String(now.getUTCMonth() + 1).padStart(2, '0');
  const safe = sanitizeFilename(originalName);
  const prefix = keyPrefix ? `${keyPrefix.replace(/\/+$/, '')}/` : '';
  return `${prefix}${yyyy}/${mm}/${randomUUID()}-${safe}`;
}
