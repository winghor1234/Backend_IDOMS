import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import multer from 'multer';
import type { Request, RequestHandler } from 'express';
import { env } from '@/config/env';
import { BadRequestError } from '@/common/errors';
import { convertImageToWebp } from '@/infra/images/image-processing';

/**
 * Multer configured for safe uploads: bytes stream to a temp dir (never buffered
 * in memory), an allowlist gates MIME type, and a hard size cap is enforced. The
 * feature service then hands the temp file to the storage adapter and deletes it.
 * Oversize / MulterError cases are translated by the global error handler.
 */
const TMP_DIR = join(tmpdir(), 'business-sync-uploads');
mkdirSync(TMP_DIR, { recursive: true });

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, TMP_DIR),
  filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname)}`),
});

const allowed = new Set(env.UPLOAD_ALLOWED_MIME);
// Browsers sometimes hand HEIC/TIFF over with an empty or generic MIME (or
// `application/octet-stream`); accept those by extension so they reach the WebP
// converter instead of being rejected here. The converter decodes the real bytes and
// is the final authority on what is a usable image.
const IMAGE_EXT_FALLBACK = new Set(['jpg', 'jpeg', 'png', 'webp', 'gif', 'tif', 'tiff', 'heic', 'heif', 'avif']);
const GENERIC_UPLOAD_MIME = new Set(['', 'application/octet-stream', 'application/zip']);

function isAcceptedUpload(mimetype: string, originalName: string): boolean {
  if (allowed.has(mimetype)) return true;
  if (GENERIC_UPLOAD_MIME.has(mimetype)) return IMAGE_EXT_FALLBACK.has(extname(originalName).slice(1).toLowerCase());
  return false;
}

const upload = multer({
  storage,
  limits: { fileSize: env.uploadMaxBytes, files: 1 },
  // Busboy's filename decoder is a no-op unless told otherwise, so non-ASCII original
  // filenames (Lao, etc.) arrive as raw UTF-8 bytes misread byte-for-byte — mojibake by
  // the time they're persisted/displayed. This tells it the wire charset is UTF-8.
  defParamCharset: 'utf8',
  fileFilter: (_req, file, cb) => {
    if (isAcceptedUpload(file.mimetype, file.originalname)) {
      cb(null, true);
    } else {
      cb(new BadRequestError(`Unsupported file type: ${file.mimetype || extname(file.originalname) || 'unknown'}`));
    }
  },
});

/**
 * After multer has written the temp file, re-encode it to WebP (see `convertImageToWebp`)
 * and mutate `req.file` in place so the downstream `storage.save` persists the WebP with
 * the right content-type/size/name. Non-raster uploads (GIF/PDF/SVG) pass through
 * unchanged.
 */
async function normalizeUploadedImageToWebp(req: Request): Promise<void> {
  const file = req.file;
  if (!file) return;
  const result = await convertImageToWebp({
    path: file.path,
    mimetype: file.mimetype,
    originalName: file.originalname,
    size: file.size,
  });
  file.path = result.path;
  file.mimetype = result.mimetype;
  file.originalname = result.originalName;
  file.size = result.size;
}

/**
 * Accept exactly one file under `field` (default "file"), then normalize it to WebP.
 * Multer parses the multipart body first; on success the image is converted before the
 * route runs. A conversion failure deletes the temp file and surfaces a 400 (the image
 * couldn't be decoded), never a 500.
 */
export const uploadSingle = (field = 'file'): RequestHandler => {
  const parse = upload.single(field);
  return (req, res, next) => {
    parse(req, res, (err?: unknown) => {
      if (err) return next(err);
      normalizeUploadedImageToWebp(req)
        .then(() => next())
        .catch((cause) => {
          if (req.file?.path) void unlink(req.file.path).catch(() => undefined);
          next(cause instanceof BadRequestError ? cause : new BadRequestError('Uploaded image could not be processed'));
        });
    });
  };
};

/**
 * Dedicated `.xlsx` upload for data imports. Kept separate from `upload` so the global image
 * allowlist (`env.UPLOAD_ALLOWED_MIME`) stays untouched. Browsers report xlsx inconsistently
 * (`…spreadsheetml.sheet`, `application/octet-stream`, `application/zip`, or empty), so the gate
 * is the `.xlsx` extension plus one of those MIME types — which also excludes legacy `.xls`.
 */
const SPREADSHEET_MIME = new Set([
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream',
  'application/zip',
  '',
]);

const spreadsheetUpload = multer({
  storage,
  limits: { fileSize: env.uploadMaxBytes, files: 1 },
  defParamCharset: 'utf8',
  fileFilter: (_req, file, cb) => {
    const isXlsx = file.originalname.toLowerCase().endsWith('.xlsx') && SPREADSHEET_MIME.has(file.mimetype);
    if (isXlsx) {
      cb(null, true);
    } else {
      cb(new BadRequestError('Unsupported file type: expected an .xlsx spreadsheet'));
    }
  },
});

/** Accept exactly one `.xlsx` spreadsheet under `field` (default "file") — for data imports. */
export const uploadSpreadsheet = (field = 'file'): RequestHandler => spreadsheetUpload.single(field);
