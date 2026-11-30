import os from 'node:os';
import { jest } from '@jest/globals';
import request from 'supertest';
import type { Express } from 'express';
// Static, so it is evaluated before the mock below is registered: this is the REAL
// parsed config, which every variant is then derived from. Nothing here re-runs zod.
import { env as realEnv } from '@/config/env';

/**
 * The service index discloses real operational detail — hostname, port, token
 * lifetimes, the rate limit, the storage layout, the mail provider and the full CORS
 * allow-list — plus links to every sibling frontend. All of it is reconnaissance an
 * unauthenticated caller has no business getting from the front door of a production
 * deployment, so `rootController` gates both panels on NODE_ENV.
 *
 * That gate is one boolean in one file and nothing downstream re-checks it, which is
 * exactly the kind of thing that gets refactored away by accident. These cases pin it
 * from the outside, over HTTP, with a development build as the positive control so a
 * pass can't come from the panels being empty for some unrelated reason.
 */
async function appFor(overrides: Partial<typeof realEnv>): Promise<Express> {
  jest.resetModules();
  jest.unstable_mockModule('@/config/env', () => ({ env: { ...realEnv, ...overrides } }));
  const { createApp } = await import('@/app');
  return createApp();
}

const PROD = { NODE_ENV: 'production', isProd: true, isDev: false, isTest: false } as const;
const DEV = { NODE_ENV: 'development', isProd: false, isDev: true, isTest: false } as const;

describe('Service index: production disclosure gate', () => {
  let prod: Express;
  let dev: Express;

  beforeAll(async () => {
    prod = await appFor(PROD);
    dev = await appFor(DEV);
  });

  // ── Positive control ────────────────────────────────────────────────────────
  // If these ever stop passing, the assertions below prove nothing: they would be
  // green simply because the panels render nowhere.

  it('discloses runtime configuration and sibling apps in development', async () => {
    const json = await request(dev).get('/').set('Accept', '*/*');
    expect(json.body.runtime).toBeDefined();
    expect(Object.keys(json.body.runtime as object).length).toBeGreaterThan(5);

    const html = await request(dev).get('/?format=html');
    expect(html.text).toContain('Runtime configuration');
    expect(html.text).toContain('Applications');
    expect(html.text).toContain(os.hostname());
  });

  // ── The gate ────────────────────────────────────────────────────────────────

  it('omits the runtime panel from the JSON index in production', async () => {
    const res = await request(prod).get('/').set('Accept', '*/*');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('runtime');
    // The rest of the index still works — this is a redaction, not an outage.
    expect(res.body.status).toBe('operational');
    expect(res.body.api.resources.length).toBeGreaterThan(0);
  });

  it('omits both panels from the landing page in production', async () => {
    const res = await request(prod).get('/?format=html');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('Runtime configuration');
    expect(res.text).not.toContain('Applications');
    // Section nav entries are built from the same model, so they go too.
    expect(res.text).not.toContain('href="#runtime"');
    expect(res.text).not.toContain('href="#applications"');
  });

  it('leaks no host, storage or CORS detail into the production page', async () => {
    const res = await request(prod).get('/?format=html');
    expect(res.text).not.toContain(os.hostname());
    expect(res.text).not.toContain(realEnv.UPLOAD_DIR);
    expect(res.text).not.toContain(realEnv.WEB_BASE_URL);
    for (const origin of realEnv.ALLOWED_ORIGINS) {
      expect(res.text).not.toContain(origin);
    }
  });

  /**
   * The gate reads NODE_ENV and nothing else. Everything below is caller-controlled:
   * none of it may re-open the panel, whichever representation is negotiated.
   */
  it('cannot be re-opened by a query parameter or a spoofed header', async () => {
    const attempts: Array<[string, Record<string, string>]> = [
      ['/', {}],
      ['/?format=json', {}],
      ['/?runtime=1', {}],
      ['/?debug=true&verbose=1', {}],
      ['/?format=json&NODE_ENV=development', {}],
      ['/', { 'X-Environment': 'development' }],
      ['/', { 'X-Forwarded-Host': 'localhost:3100', 'X-Forwarded-Proto': 'http' }],
      ['/', { Host: 'localhost' }],
    ];

    for (const [path, headers] of attempts) {
      const res = await request(prod).get(path).set('Accept', '*/*').set(headers);
      expect({ path, hasRuntime: 'runtime' in res.body }).toEqual({ path, hasRuntime: false });
    }

    for (const [path, headers] of attempts) {
      const res = await request(prod)
        .get(`${path}${path.includes('?') ? '&' : '?'}format=html`)
        .set(headers);
      expect({ path, leaked: res.text.includes(os.hostname()) }).toEqual({ path, leaked: false });
    }
  });

  it('never reflects a malformed Host header into the copy-paste snippets', async () => {
    const res = await request(prod)
      .get('/?format=html')
      .set('Host', 'evil.test/"><script>alert(1)</script>');
    expect(res.text).not.toContain('<script>alert(1)</script>');
    expect(res.text).toContain(`http://localhost:${realEnv.PORT}`);
  });
});
