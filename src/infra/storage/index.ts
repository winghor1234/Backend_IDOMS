import { env } from '@/config/env';
import { LocalStorageAdapter } from '@/infra/storage/local.adapter';
import { S3StorageAdapter } from '@/infra/storage/s3.adapter';
import type { StorageAdapter, StorageSaveInput, StoredObject } from '@/infra/storage/storage.interface';

let instance: StorageAdapter | null = null;

/**
 * Where storage usage is reported, when something has registered to receive it.
 *
 * Registration rather than a direct import, matching `setSessionStateReader` in the access
 * library: `infra/` must not depend on `modules/`, and a metering feature is emphatically a
 * module. The sink stays null in tests and in any process that never wires it, which makes
 * the decorator below a no-op rather than a mock everyone has to remember.
 */
export interface StorageUsageSink {
  onSaved(input: { object: StoredObject; organizationId?: bigint; branchId?: bigint; keyPrefix?: string }): void;
  onDeleted(input: { key: string }): void;
}

let usageSink: StorageUsageSink | null = null;

export function setStorageUsageSink(sink: StorageUsageSink | null): void {
  usageSink = sink;
}

/**
 * Wrap an adapter so every byte written or removed is reported.
 *
 * This is the ONE funnel. `db.file.create` can be called from any repository, so hooking the
 * File row would mean remembering every place, and a module that silently goes unmeasured the
 * day someone adds one. Every one of those paths reaches storage through `save()`.
 *
 * Reporting happens AFTER the underlying call resolves and never inside its promise chain,
 * so a sink that throws cannot fail an upload.
 */
function withUsageMetering(adapter: StorageAdapter): StorageAdapter {
  return {
    driver: adapter.driver,
    getUrl: (key) => adapter.getUrl(key),
    exists: (key) => adapter.exists(key),

    async save(input: StorageSaveInput): Promise<StoredObject> {
      const object = await adapter.save(input);
      try {
        usageSink?.onSaved({
          object,
          organizationId: input.organizationId,
          branchId: input.branchId,
          keyPrefix: input.keyPrefix,
        });
      } catch {
        // Swallowed on purpose: the bytes are already stored and the caller's upload
        // succeeded. A metering failure must not turn that into an error response.
      }
      return object;
    },

    async delete(key: string): Promise<void> {
      await adapter.delete(key);
      try {
        usageSink?.onDeleted({ key });
      } catch {
        // Same reasoning as `save` — the object is gone either way.
      }
    },
  };
}

/** Lazily construct the adapter chosen by STORAGE_DRIVER; reused thereafter. */
export function getStorage(): StorageAdapter {
  if (!instance) {
    const base = env.STORAGE_DRIVER === 's3' ? new S3StorageAdapter() : new LocalStorageAdapter();
    instance = withUsageMetering(base);
  }
  return instance;
}

export * from '@/infra/storage/storage.interface';
