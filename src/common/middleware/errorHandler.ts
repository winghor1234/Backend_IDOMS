import type { ErrorRequestHandler, RequestHandler } from 'express';
import { ZodError } from 'zod';
import { AppError, BadRequestError, NotFoundError, ValidationError } from '@/common/errors';
import { logger } from '@/config/logger';

/** 404 for anything that fell through the router. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route not found: ${req.method} ${req.path}`));
};

/** The loosely-typed shape of the framework/library errors sniffed below. */
interface LibraryError {
  type?: string;
  status?: number;
  name?: string;
  message?: string;
  code?: string;
}

/** Zod validation failure → 422 with a FastAPI-style per-field `detail` array. */
function fromZodError(err: unknown): AppError | null {
  if (!(err instanceof ZodError)) return null;
  return new ValidationError(
    'One or more fields are invalid.',
    err.issues.map((i) => ({ loc: i.path.map(String), msg: i.message, type: i.code })),
  );
}

/** body-parser: malformed JSON (400) or an oversized body (413). */
function fromBodyParser(err: LibraryError): AppError | null {
  if (err.type === 'entity.parse.failed') return new BadRequestError('Malformed JSON body');
  if (err.type === 'entity.too.large') {
    return Object.assign(new BadRequestError('Request body too large'), {
      statusCode: 413,
      code: 'payload_too_large',
    });
  }
  return null;
}

/** multer upload errors: file-too-large (413) or a generic upload failure (400). */
function fromMulter(err: LibraryError): AppError | null {
  if (err.name !== 'MulterError') return null;
  const tooBig = err.code === 'LIMIT_FILE_SIZE';
  const e = new BadRequestError(tooBig ? 'File too large' : (err.message ?? 'Upload error'));
  return tooBig ? Object.assign(e, { statusCode: 413, code: 'payload_too_large' }) : e;
}

/**
 * Prisma known-request errors → the 4xx they actually are.
 *
 * Without this they match nothing in `normalize()` and fall through as bare 500
 * `internal_error`, which reads as "the server is broken" for conditions a caller can fix —
 * and hides the recoverable step. A unique-constraint violation on a pairing/enrolment row
 * would otherwise look exactly like a crash.
 *
 * Sniffed by `code` rather than `instanceof`: the generated client is re-exported through
 * `@/generated/prisma`, and importing an error class here would tie the one piece of
 * middleware every route shares to that build artifact.
 *
 * Messages stay generic on purpose. `err.meta.target` names the columns that collided and
 * belongs in the log, not on the wire — a module that wants to say which value clashed
 * should catch it at the service layer and throw its own ConflictError.
 */
function isPrismaErrorCode(code: string | undefined): boolean {
  return typeof code === 'string' && /^P\d{4}$/.test(code);
}

function fromPrisma(err: LibraryError): AppError | null {
  switch (err.code) {
    case 'P2002':
      return Object.assign(new BadRequestError('That value is already taken'), {
        statusCode: 409,
        code: 'conflict',
      });
    case 'P2003':
      return Object.assign(new BadRequestError('A referenced record is missing or still in use'), {
        statusCode: 409,
        code: 'conflict',
      });
    case 'P2025':
      return new NotFoundError('Record not found');
    default:
      return null;
  }
}

/** CORS rejection surfaced from config/cors.ts → 403. */
function fromCors(err: LibraryError): AppError | null {
  if (typeof err.message === 'string' && err.message.startsWith('Origin not allowed by CORS')) {
    return Object.assign(new BadRequestError(err.message), { statusCode: 403, code: 'forbidden' });
  }
  return null;
}

/**
 * Normalize framework/library errors into our AppError hierarchy where we can.
 * First matching source wins — the order (AppError → Zod → body-parser → multer →
 * CORS → Prisma) is deliberate; an unrecognized error returns null and is treated as a 500.
 *
 * Prisma goes last: a service that already caught P2002 and threw its own ConflictError with
 * a message naming the row is an AppError, and wins on the first line.
 */
function normalize(err: unknown): AppError | null {
  if (err instanceof AppError) return err;
  const zodError = fromZodError(err);
  if (zodError) return zodError;
  const libErr = err as LibraryError;
  return fromBodyParser(libErr) ?? fromMulter(libErr) ?? fromCors(libErr) ?? fromPrisma(libErr);
}

/**
 * Error codes whose `details` are safe and useful for the CLIENT to read (as
 * `meta`), beyond the bare `{ detail, code }` every other error gets. Deliberately
 * narrow: `errorHandler` drops `details` for everything else on purpose, so a new
 * error class must earn a spot here rather than leak information by default.
 */
const DETAIL_BEARING = new Set([
  'too_many_requests',
  'limit_exceeded',
  // Which trashed record is holding the value, so the SPA can offer "restore it" with a
  // link rather than a dead-end "already exists" about a row the user cannot see.
  'conflict_with_trashed',
  // How many translations a language delete would destroy, so Settings ▸ Language can put
  // the number in front of the owner and offer "disable" instead. A bare 409 would be an
  // unactionable refusal about rows they cannot see.
  'language_in_use',
  // The provider's verbatim refusal plus which recipients it named, so the email-testing
  // console can say "this address is not verified" rather than "send failed". The same
  // sentence is already in `detail`; `meta` is what lets a client act on it without
  // parsing prose.
  'mail_rejected',
  // WHICH identity field clashed and why (+ a free username to offer), so the add-staff form
  // can mark the right box and translate the reason instead of echoing English prose.
  'identity_conflict',
  // WHY an admin may not change this person's sign-in details (owner / other shop / …), so
  // the portal can explain it in the viewer's language.
  'credentials_not_managed',
  // Obligation tracking: which company already owns the TIN (so registration can offer
  // "link"), and which registration sections block a submit.
  'duplicate_tin',
  'incomplete_sections',
]);

/**
 * The single place every error becomes an HTTP response. Emits the `{ detail, code }`
 * shape the SPA expects (validation `detail` is an array; everything else a string),
 * plus an optional `meta` for the small allowlist of codes above.
 *
 * NOTE ON WIRE SHAPE: the FastAPI reference emits `{ error, message, details }`.
 * The SPA parses BOTH that and `{ detail }`, so `{ detail, code }` (the spec's
 * mandated contract) is fully compatible. To mirror the reference verbatim instead,
 * change the `body` object below — it's the only line that decides the shape.
 */
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  if (res.headersSent) return;

  const appErr = normalize(err);
  const status = appErr?.statusCode ?? 500;
  const code = appErr?.code ?? 'internal_error';

  // 5xx and unknown errors are logged at full fidelity; their message is hidden
  // from the client (programmer error → don't leak internals).
  if (!appErr || status >= 500) {
    logger.error({ err, requestId: req.id, path: req.path, method: req.method }, 'Unhandled error');
  } else if (isPrismaErrorCode((err as LibraryError).code)) {
    // A raw Prisma error reaching here means no service caught it — `fromPrisma` has since
    // turned it into an honest 4xx, but the fact that nothing handled it is still worth
    // seeing. Logged at warn so it stays visible without the 5xx alerting weight, and with
    // `meta.target`, which is deliberately kept off the wire.
    logger.warn(
      { err, requestId: req.id, path: req.path, method: req.method, status },
      'Unhandled Prisma error',
    );
  }

  const detail =
    appErr instanceof ValidationError
      ? appErr.details
      : status >= 500
        ? 'Internal server error'
        : (appErr?.message ?? 'Error');

  const meta =
    appErr &&
    !(appErr instanceof ValidationError) &&
    DETAIL_BEARING.has(code) &&
    appErr.details !== undefined
      ? appErr.details
      : undefined;

  // Errors must never be cached. Without this the response leaves here with no
  // Cache-Control at all, and the CDN stamps its own browser TTL on it — a transient
  // 404 for an /uploads image then sticks in the browser for hours, long after the file
  // is back, which reads to the user as "the image is permanently broken". Set before
  // appErr.headers so an error that deliberately sends its own directive still wins.
  res.setHeader('Cache-Control', 'no-store');

  if (appErr?.headers) {
    for (const [k, v] of Object.entries(appErr.headers)) res.setHeader(k, v);
  }

  res.status(status).json(meta !== undefined ? { detail, code, meta } : { detail, code });
};
