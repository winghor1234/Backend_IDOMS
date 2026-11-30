/**
 * Image seeding helper.
 *
 * Uploads the local `.avif` assets under `assets/images/` through the real storage
 * adapter (`getStorage()`, driven by `STORAGE_DRIVER` — s3/R2 in dev) and records a
 * `File` row for each. Domain modules then point a `Modules*Media.file_id` (or a
 * `*_storage_key` quad, or a scalar `*_url`) at the result.
 *
 * IDEMPOTENT + R2-friendly: each asset is stored under a DETERMINISTIC key
 * (`seed/org/<orgId>/<domain>/<slot>.avif`, no uuid/date). Before uploading we look for
 * an existing `File` with that key and, if present, reuse it — so a re-seed neither
 * re-uploads the object nor creates a second `File` row. (We extended the adapter's
 * `save()` to accept an explicit `key`; see src/infra/storage.)
 *
 * …but the row alone is not enough. `File` rows outlive a STORAGE_DRIVER change and the objects
 * do not, so a row written against R2 names a key that simply is not on local disk. The reuse
 * branch therefore confirms with `storage.exists(key)` and, when the bytes are gone, re-uploads
 * the asset under the same key and updates the row in place (counted as `repaired`). Without
 * that check a post-swap re-seed prints `N reused`, writes nothing, and every image 404s.
 *
 * BEST-EFFORT: every failure is caught and counted, never thrown, so the core data
 * always seeds even if R2 is briefly unreachable. Call `logImageSummary()` at the end of
 * the run to surface `linked N / reused M / failed K`.
 *
 * URL semantics on a PRIVATE bucket (R2): the DB stores the KEY; services re-sign it per
 * request (branches/files, and every user avatar — /me, members, users — via
 * src/infra/storage/avatar.ts, so `User.avatar_url` stores the KEY too — as does
 * `Organization.logo_url`, since the org-logo upload gave that column a re-sign path).
 */
import { statSync } from 'node:fs';
import { dirname, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PrismaClient } from '@/generated/prisma/client';
import { getStorage } from '@/infra/storage';

const HERE = dirname(fileURLToPath(import.meta.url));
/** Repo `assets/images` dir (scripts/seed/dev → ../../../assets/images). */
export const ASSETS_DIR = resolve(HERE, '../../../assets/images');

/** Absolute path to an asset given its path relative to `assets/images`. */
export function assetPath(relative: string): string {
  return resolve(ASSETS_DIR, relative);
}

const CONTENT_TYPES: Record<string, string> = {
  '.avif': 'image/avif',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function contentTypeFor(file: string): string {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream';
}

/** Run-scoped counters so the orchestrator can report what the image pass did. */
export const imageStats = { linked: 0, reused: 0, repaired: 0, failed: 0 };

export function resetImageStats(): void {
  imageStats.linked = 0;
  imageStats.reused = 0;
  imageStats.repaired = 0;
  imageStats.failed = 0;
}

export function logImageSummary(): void {
  const { linked, reused, repaired, failed } = imageStats;
  const total = linked + reused + repaired + failed;
  const flag = failed > 0 ? '⚠' : '✓';
  console.log(
    `  ${flag} images: ${linked} uploaded, ${reused} reused, ${repaired} repaired, ${failed} failed (of ${total} — storage: ${getStorage().driver})`,
  );
  if (failed > 0) {
    console.warn(
      '    Some images failed to upload — check STORAGE_DRIVER / R2 credentials in .env. ' +
        'Core data still seeded; re-run to retry only the failures.',
    );
  }
}

export interface SeededImage {
  fileId: bigint;
  key: string;
  /** A loadable URL (presigned for s3/R2). Store on RAW scalar-url columns only. */
  url: string;
  filename: string;
  size: number;
  contentType: string;
}

export interface SeedImageOpts {
  /** Owning org, or null for a global image. */
  orgId: bigint | null;
  /** Who "uploaded" it (the demo owner) — nullable. */
  uploaderId?: bigint | null;
  /** Logical group, e.g. `avatars`, `logos` — a key + prefix segment. */
  domain: string;
  /** Stable per-row identifier within the domain, e.g. a login name or an org slug. */
  slot: string;
  /** Asset path relative to `assets/images`, e.g. `profiles/profile-male1.avif`. */
  asset: string;
}

/** Deterministic storage key for a seed image — stable across runs (no uuid/date). */
function seedKey(opts: SeedImageOpts): string {
  const org = opts.orgId === null ? 'global' : String(opts.orgId);
  const ext = extname(opts.asset).toLowerCase() || '.avif';
  const slot = opts.slot.replace(/[^A-Za-z0-9._-]+/g, '-');
  return `seed/org/${org}/${opts.domain}/${slot}${ext}`;
}

/**
 * Upload one asset (or reuse the existing File) and return its File id + metadata.
 * Returns null on any failure (missing asset / storage error), having counted it.
 */
export async function seedImageFile(prisma: PrismaClient, opts: SeedImageOpts): Promise<SeededImage | null> {
  const key = seedKey(opts);
  const storage = getStorage();
  const filename = opts.asset.split('/').pop() ?? 'image.avif';
  const contentType = contentTypeFor(opts.asset);
  try {
    const existing = await prisma.file.findFirst({ where: { key } });
    if (existing) {
      // A `File` row is NOT proof the bytes are reachable. Rows survive a STORAGE_DRIVER swap;
      // objects do not — every row written against R2 stays behind when the driver flips to
      // local, and reusing it blindly reports `N reused`, writes nothing, and leaves the image
      // a 404. Ask the store instead, and re-upload under the SAME key when it says no, keeping
      // the existing row so nothing pointing at `file_id` has to move.
      if (await storage.exists(key)) {
        imageStats.reused += 1;
        return {
          fileId: existing.id,
          key,
          url: await storage.getUrl(key),
          filename: existing.filename ?? opts.asset,
          size: existing.size_bytes ?? 0,
          contentType: existing.content_type ?? contentType,
        };
      }

      const repairSize = statSync(assetPath(opts.asset)).size;
      const restored = await storage.save({
        tmpPath: assetPath(opts.asset),
        originalName: filename,
        contentType,
        size: repairSize,
        key,
      });
      await prisma.file.update({
        where: { id: existing.id },
        // `bucket` matters: the row still names the old store ('hankha'), and leaving it there
        // would misreport where the object now lives.
        data: {
          bucket: restored.bucket,
          filename,
          content_type: contentType,
          size_bytes: repairSize,
        },
      });
      imageStats.repaired += 1;
      return {
        fileId: existing.id,
        key: restored.key,
        url: restored.url,
        filename,
        size: repairSize,
        contentType,
      };
    }

    const abs = assetPath(opts.asset);
    const size = statSync(abs).size;
    const stored = await storage.save({ tmpPath: abs, originalName: filename, contentType, size, key });

    const file = await prisma.file.create({
      data: {
        organization_id: opts.orgId,
        bucket: stored.bucket,
        key: stored.key,
        filename,
        content_type: contentType,
        size_bytes: size,
        uploaded_by_id: opts.uploaderId ?? null,
      },
    });
    imageStats.linked += 1;
    return { fileId: file.id, key: stored.key, url: stored.url, filename, size, contentType };
  } catch (err) {
    imageStats.failed += 1;
    console.warn(`    image failed (${opts.asset} → ${key}): ${(err as Error).message}`);
    return null;
  }
}
