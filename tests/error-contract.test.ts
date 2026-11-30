import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { ConflictError, ForbiddenError, IdentityConflictError, LanguageInUseError } from '@/common/errors';
import { errorHandler } from '@/common/middleware/errorHandler';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * Infra-free characterization of the HTTP error contract (`{ detail, code }`).
 *
 * These pin the body-parser + Zod + errorHandler wire shapes that the Zod 4 and
 * Express 5 migrations pass straight through. Every case fails at parsing or schema
 * validation BEFORE any repository call, so no database is needed and this runs
 * under the default `npm test` (it is intentionally NOT gated by RUN_INTEGRATION).
 * The DB-dependent cases (duplicated-param dedupe, upload 413, org onboarding) live
 * in the RUN_INTEGRATION suites.
 *
 * `/auth/reset-password` is used for the schema cases: it validates before the service,
 * so no repository is reached. Its limiter is 10/hour and jest gives each test file its
 * own in-memory store, so the three calls below cannot flake on a 429 — but keep that
 * headroom in mind before adding more cases here.
 */
describe('HTTP error contract (infra-free)', () => {
  let app: Express;
  let server: Server;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
  });

  afterAll(async () => {
    await closeServer(server);
  });

  it('404s an unknown route as { detail: string, code: "not_found" }', async () => {
    const res = await request(server).get('/api/v1/definitely-not-a-route');
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('not_found');
    expect(typeof res.body.detail).toBe('string');
  });

  it('400s a malformed JSON body as { detail: "Malformed JSON body", code: "bad_request" }', async () => {
    const res = await request(server)
      .post('/api/v1/auth/reset-password')
      .set('Content-Type', 'application/json')
      .send('{ "token": '); // deliberately truncated → JSON parse failure
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('bad_request');
    expect(res.body.detail).toBe('Malformed JSON body');
  });

  it('413s an oversize body as { code: "payload_too_large" }', async () => {
    const huge = 'x'.repeat(1_100_000); // exceeds the 1mb BODY_LIMIT
    const res = await request(server)
      .post('/api/v1/auth/reset-password')
      .send({ token: 't', new_password: huge });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('payload_too_large');
  });

  it('422s a schema-invalid body as { detail: DetailIssue[], code: "validation_error" }', async () => {
    const res = await request(server).post('/api/v1/auth/reset-password').send({}); // missing token + new_password
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('validation_error');
    // Structure is the contract; issue messages/type codes are allowed to drift across the Zod 4 upgrade.
    expect(Array.isArray(res.body.detail)).toBe(true);
    expect(res.body.detail.length).toBeGreaterThanOrEqual(1);
    const issue = res.body.detail[0];
    expect(issue.loc[0]).toBe('body');
    expect(typeof issue.msg).toBe('string');
    expect(typeof issue.type).toBe('string');
  });
});

/**
 * Prisma errors reaching the global handler.
 *
 * Driven directly rather than through a route, because provoking a real constraint violation
 * needs a database and this file is deliberately infra-free.
 *
 * These used to fall through `normalize()` — which knew AppError, Zod, body-parser, multer and
 * CORS, but not Prisma — and land as a bare 500 `internal_error`. That is how a recoverable,
 * named conflict on a unique column read as "the server is broken", with the actual cause
 * visible only in a pod log.
 */
describe('Prisma errors in the HTTP error contract', () => {
  function run(err: unknown) {
    const headers: Record<string, string> = {};
    const res = {
      headersSent: false,
      statusCode: 0,
      body: undefined as unknown,
      setHeader: (k: string, v: string) => {
        headers[k.toLowerCase()] = v;
      },
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
    const req = { id: 'req-1', path: '/api/v1/x', method: 'POST' };
    errorHandler(err, req as never, res as never, (() => {}) as never);
    return { status: res.statusCode, body: res.body as { detail: string; code: string }, headers };
  }

  it('maps a unique-constraint violation to 409 conflict, not 500', () => {
    const { status, body } = run(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['organization_id', 'barcode'] },
      }),
    );
    expect(status).toBe(409);
    expect(body.code).toBe('conflict');
  });

  it('never puts the colliding column names on the wire', () => {
    // `meta.target` names schema internals. It belongs in the log; a service that wants to say
    // which value clashed should catch P2002 itself and throw its own ConflictError.
    const { body } = run(
      Object.assign(new Error('Unique constraint failed'), {
        code: 'P2002',
        meta: { target: ['organization_id', 'barcode'] },
      }),
    );
    expect(JSON.stringify(body)).not.toMatch(/barcode/);
  });

  it('maps a missing record to 404 and a foreign-key failure to 409', () => {
    expect(run(Object.assign(new Error('nope'), { code: 'P2025' })).status).toBe(404);
    expect(run(Object.assign(new Error('fk'), { code: 'P2003' })).status).toBe(409);
  });

  it('leaves an unrecognised Prisma code as a 500 rather than guessing', () => {
    const { status, body } = run(Object.assign(new Error('boom'), { code: 'P1001' }));
    expect(status).toBe(500);
    expect(body.code).toBe('internal_error');
    expect(body.detail).toBe('Internal server error');
  });

  it('lets a service that already handled the conflict keep its own message', () => {
    // AppError wins on the first line of `normalize()`, so the specific sentence a service
    // throws is not replaced by the generic mapping below it.
    const { status, body } = run(new ConflictError('That barcode belongs to “Noy”'));
    expect(status).toBe(409);
    expect(body.code).toBe('conflict');
    // The remedy names the row holding the value; `detail` is what carries it on a 4xx.
    expect(body.detail).toBe('That barcode belongs to “Noy”');
  });
});

/**
 * Errors that carry `details` must actually reach the wire as `meta`: their codes sit on
 * `errorHandler`'s `DETAIL_BEARING` allowlist, and a typo in that Set silently drops the
 * payload with no type error to catch it. Errors that carry no `details` must fall back to the
 * bare `{ detail, code }` shape rather than growing an accidental `meta: undefined`.
 */
describe('Detail-bearing errors in the HTTP error contract', () => {
  function run(err: unknown) {
    const res = {
      headersSent: false,
      statusCode: 0,
      body: undefined as unknown,
      setHeader: () => {},
      status(code: number) {
        this.statusCode = code;
        return this;
      },
      json(payload: unknown) {
        this.body = payload;
        return this;
      },
    };
    const req = { id: 'req-1', path: '/api/v1/x', method: 'POST' };
    errorHandler(err, req as never, res as never, (() => {}) as never);
    return {
      status: res.statusCode,
      body: res.body as { detail: string; code: string; meta?: unknown },
    };
  }

  it('carries field + reason + suggestion through as meta on identity_conflict', () => {
    const { status, body } = run(
      new IdentityConflictError('That username is taken', {
        field: 'username',
        reason: 'taken',
        suggestion: 'noy.2',
      }),
    );
    expect(status).toBe(409);
    expect(body.code).toBe('identity_conflict');
    expect(body.meta).toEqual({ field: 'username', reason: 'taken', suggestion: 'noy.2' });
  });

  it('carries the translation count through as meta on language_in_use', () => {
    const { status, body } = run(
      new LanguageInUseError('This language still has translations', { code: 'km', translation_count: 3412 }),
    );
    expect(status).toBe(409);
    expect(body.code).toBe('language_in_use');
    expect(body.meta).toEqual({ code: 'km', translation_count: 3412 });
  });

  it('reaches the wire as a bare { detail, code } with no meta for forbidden', () => {
    const { status, body } = run(new ForbiddenError('Permission denied', { hidden: 'internals' }));
    expect(status).toBe(403);
    expect(body.code).toBe('forbidden');
    expect(body.detail).toBe('Permission denied');
    expect(body.meta).toBeUndefined();
  });
});
