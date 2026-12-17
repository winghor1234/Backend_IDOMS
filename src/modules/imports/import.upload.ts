import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import multer from 'multer';
import type { RequestHandler } from 'express';
import { BadRequestError } from '@/common/errors';
import { MAX_FILE_BYTES } from '@/modules/imports/import.rules';

const TMP_DIR = join(tmpdir(), 'ots-imports');
mkdirSync(TMP_DIR, { recursive: true });

const ALLOWED = ['.xlsx', '.csv'];

/** One `.xlsx` / `.csv` up to 10 MB under the `file` field (the design's import limits). */
export const uploadImportFile: RequestHandler = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, TMP_DIR),
    filename: (_req, file, cb) => cb(null, `${randomUUID()}${extname(file.originalname).toLowerCase()}`),
  }),
  limits: { fileSize: MAX_FILE_BYTES, files: 1 },
  defParamCharset: 'utf8',
  fileFilter: (_req, file, cb) => {
    if (ALLOWED.includes(extname(file.originalname).toLowerCase())) cb(null, true);
    else cb(new BadRequestError('Choose an .xlsx or .csv file'));
  },
}).single('file');
