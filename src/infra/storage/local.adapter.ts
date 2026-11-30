import { createReadStream, createWriteStream } from 'node:fs';
import { access, mkdir, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { env } from '@/config/env';
import {
  buildStorageKey,
  type StorageAdapter,
  type StorageSaveInput,
  type StoredObject,
} from '@/infra/storage/storage.interface';

/**
 * Local-disk backend. Bytes are streamed (never buffered whole) from multer's temp
 * file into UPLOAD_DIR/<key>. `url` is a relative path served by the static mount
 * in app.ts. Good for dev / single-host; use the S3 adapter for horizontal scale.
 */
export class LocalStorageAdapter implements StorageAdapter {
  readonly driver = 'local' as const;
  private readonly baseDir = resolve(env.UPLOAD_DIR);

  async save(input: StorageSaveInput): Promise<StoredObject> {
    const key = input.key ?? buildStorageKey(input.originalName, input.keyPrefix);
    const dest = join(this.baseDir, key);
    await mkdir(dirname(dest), { recursive: true });
    await pipeline(createReadStream(input.tmpPath), createWriteStream(dest));
    return {
      bucket: 'local',
      key,
      url: this.publicUrl(key),
      filename: input.originalName,
      contentType: input.contentType,
      size: input.size,
    };
  }

  async delete(key: string): Promise<void> {
    try {
      await unlink(join(this.baseDir, key));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    }
  }

  getUrl(key: string): Promise<string> {
    return Promise.resolve(this.publicUrl(key));
  }

  async exists(key: string): Promise<boolean> {
    try {
      await access(join(this.baseDir, key));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * `save()` and `getUrl()` must never drift on this — a saved-time URL and a re-signed-on-read
   * URL are the same string for this driver, unlike S3's per-read presign. `PUBLIC_API_URL` empty
   * (dev default) keeps the historical relative `/uploads/<key>`; set in production it makes the
   * URL absolute, because there the SPA and this API do not share an origin.
   */
  private publicUrl(key: string): string {
    const base = env.PUBLIC_API_URL.replace(/\/$/, '');
    return `${base}/uploads/${key}`;
  }
}
