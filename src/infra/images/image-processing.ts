import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import convertHeic from 'heic-convert';
import sharp from 'sharp';

/**
 * Normalize raster uploads to WebP — one well-supported, well-compressed format for the
 * whole app — decoded from whatever the client sent (JPEG/PNG/WebP/TIFF/AVIF and HEIC/HEIF,
 * the iPhone default). Output is re-encoded at a fixed quality and the longest edge is
 * capped, so a multi-megabyte phone photo lands as a few hundred KB.
 *
 * WebP inputs are re-encoded rather than passed through: the re-encode is what applies EXIF
 * rotation and the dimension cap, so passing them through would let an oversized WebP skip
 * both.
 *
 * Types that must NOT be rasterized are passed through untouched:
 *   - GIF  → would lose animation (a single WebP frame)
 *   - SVG  → vector; rasterizing throws away scalability (and it isn't accepted upstream)
 *   - PDF  → a document, not an image
 *
 * sharp's bundled libvips cannot decode BMP, so BMP is intentionally absent below (it is
 * also not accepted by the upload MIME allowlist).
 */

/** Raster MIME types sharp can decode and we re-encode to WebP. */
const CONVERTIBLE_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/tiff',
  'image/avif',
  'image/heic',
  'image/heif',
]);

/** Extension fallback for browsers that hand HEIC/TIFF over with an empty/generic MIME. */
const CONVERTIBLE_EXT = new Set(['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'avif', 'heic', 'heif']);
const GENERIC_MIME = new Set(['', 'application/octet-stream', 'application/zip']);

/** Longest edge kept; large photos shrink hard, images already smaller are left as-is. */
const MAX_DIMENSION = 2560;
/** WebP quality 0–100. 80 (sharp's default) is visually clean for photography. */
const WEBP_QUALITY = 80;
/** WebP encoder effort 0–6 (higher = smaller + slower). 4 balances size vs. latency. */
const WEBP_EFFORT = 4;

const TMP_DIR = join(tmpdir(), 'business-sync-uploads');
mkdirSync(TMP_DIR, { recursive: true });

export interface ImageInput {
  /** Path to the temp file multer wrote. */
  path: string;
  mimetype: string;
  originalName: string;
  size: number;
}

export interface ImageResult {
  path: string;
  mimetype: string;
  originalName: string;
  size: number;
  /** True when the bytes were re-encoded to WebP; false when passed through verbatim. */
  converted: boolean;
}

function fileExt(name: string): string {
  const ext = extname(name);
  return ext ? ext.slice(1).toLowerCase() : '';
}

/** Whether this upload is a raster we should re-encode to WebP. */
export function shouldConvertToWebp(mimetype: string, originalName: string): boolean {
  if (CONVERTIBLE_MIME.has(mimetype)) return true;
  if (GENERIC_MIME.has(mimetype)) return CONVERTIBLE_EXT.has(fileExt(originalName));
  return false;
}

/**
 * HEIC/HEIF must be decoded by heic-convert before sharp sees it: sharp's bundled libvips
 * throws on Apple's tiled HEIC (the iref-reference security limit / grid assembly), which
 * is exactly the format iPhones produce.
 */
function isHeicInput(mimetype: string, originalName: string): boolean {
  if (mimetype === 'image/heic' || mimetype === 'image/heif') return true;
  if (GENERIC_MIME.has(mimetype)) {
    const ext = fileExt(originalName);
    return ext === 'heic' || ext === 'heif';
  }
  return false;
}

/**
 * Convert a raster upload to a size-reduced WebP, or pass it through unchanged when it
 * isn't a convertible raster. On conversion the ORIGINAL temp file is deleted and a new
 * `*.webp` temp file is returned; either way the caller owns `result.path` and must
 * delete it after storing (the same contract multer's temp file already had).
 *
 * Throws if sharp cannot decode the bytes (corrupt/unsupported) — the caller maps that
 * to a 400 so the client sees a clear "couldn't process this image", not a 500.
 */
export async function convertImageToWebp(input: ImageInput): Promise<ImageResult> {
  if (!shouldConvertToWebp(input.mimetype, input.originalName)) {
    return { path: input.path, mimetype: input.mimetype, originalName: input.originalName, size: input.size, converted: false };
  }

  const outPath = join(TMP_DIR, `${randomUUID()}.webp`);
  // sharp's bundled libvips can't assemble Apple's tiled HEIC grids, so HEIC/HEIF is first
  // decoded to a JPEG buffer by heic-convert (libheif); every other format sharp reads
  // straight from the temp file. `sharp()` accepts a path or a buffer interchangeably.
  const source: string | Buffer = isHeicInput(input.mimetype, input.originalName)
    ? await convertHeic({ buffer: await readFile(input.path), format: 'JPEG', quality: 0.92 })
    : input.path;
  const { size } = await sharp(source, { failOn: 'none' })
    .rotate() // apply EXIF orientation before the metadata is dropped
    .resize({ width: MAX_DIMENSION, height: MAX_DIMENSION, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: WEBP_QUALITY, effort: WEBP_EFFORT })
    .toFile(outPath);

  await unlink(input.path).catch(() => undefined);
  const base = input.originalName.replace(/\.[^./\\]+$/, '') || 'image';
  return { path: outPath, mimetype: 'image/webp', originalName: `${base}.webp`, size, converted: true };
}
