import express from 'express';
import request from 'supertest';
import { setupSwagger } from '../swagger';

/**
 * The OpenAPI document actually builds.
 *
 * Worth its own test because `setupSwagger` wraps `buildDocument()` in a try/catch that logs a
 * warning and moves on — by design, so a documentation bug can never stop the API booting. The
 * cost of that design is that a broken registration is completely silent: `/docs` simply is not
 * there, and nothing fails until somebody goes looking for it. This is the thing that fails.
 */

function docsApp() {
  const app = express();
  setupSwagger(app);
  return app;
}

describe('OpenAPI document', () => {
  it('builds and serves', async () => {
    const res = await request(docsApp()).get('/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.0.0');
  });

  it('documents the sign-in surface', async () => {
    const { body } = await request(docsApp()).get('/openapi.json');
    const paths = Object.keys(body.paths ?? {});

    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/auth/login',
        '/api/v1/auth/refresh',
        '/api/v1/auth/webauthn/login/options',
        '/api/v1/auth/webauthn/login/verify',
      ]),
    );
  });

  it('documents the current-user surface', async () => {
    const { body } = await request(docsApp()).get('/openapi.json');
    const paths = Object.keys(body.paths ?? {});

    expect(paths).toEqual(
      expect.arrayContaining([
        '/api/v1/me',
        '/api/v1/me/change-password',
        '/api/v1/me/security/sessions',
        '/api/v1/me/security/sessions/{id}',
      ]),
    );
  });

  it('gives every documented operation at least one response', async () => {
    const { body } = await request(docsApp()).get('/openapi.json');
    const bare: string[] = [];
    for (const [path, ops] of Object.entries<Record<string, { responses?: object }>>(body.paths ?? {})) {
      for (const [method, op] of Object.entries(ops)) {
        if (Object.keys(op.responses ?? {}).length === 0) bare.push(`${method.toUpperCase()} ${path}`);
      }
    }
    expect(bare).toEqual([]);
  });
});
