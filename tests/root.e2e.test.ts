import request from 'supertest';
import type { Express } from 'express';
import { createApp } from '@/app';
import { API_CATEGORIES, API_RESOURCES } from '@/api';
import { API_PREFIX } from '@/config/constants';
import { closeServer, listenOnLoopback, type Server } from './support/http-server';

/**
 * The service index at `GET /`. Infra-free — the handler touches no repository, so this
 * runs under the default `npm test` rather than the RUN_INTEGRATION suites (same
 * reasoning as `tests/error-contract.test.ts`).
 *
 * The point of these is the content-negotiation contract (curl gets JSON, browsers get
 * the landing page) and the guarantee that the published catalog cannot drift from
 * `API_RESOURCES` — the same array `apiV1Router` is built from.
 */
describe('Service index (infra-free)', () => {
  let app: Express;
  let server: Server;

  beforeAll(async () => {
    app = createApp();
    server = await listenOnLoopback(app);
  });

  afterAll(async () => {
    await closeServer(server);
  });

  it('serves JSON to a wildcard Accept header (curl, fetch)', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    expect(res.status).toBe(200);
    expect(res.type).toBe('application/json');
    expect(res.body.api.base).toBe(API_PREFIX);
    expect(res.body.status).toBe('operational');
    expect(typeof res.body.started_at).toBe('string');
  });

  it('serves the landing page to a browser', async () => {
    const res = await request(server).get('/').set('Accept', 'text/html,application/xhtml+xml');
    expect(res.status).toBe(200);
    expect(res.type).toBe('text/html');
    expect(res.text).toContain('<h1>');
    // The page must stay self-contained: no external stylesheet or script.
    expect(res.text).not.toMatch(/<link[^>]+rel="stylesheet"/);
    expect(res.text).not.toMatch(/<script[^>]+src=/);
  });

  it('honors ?format to override negotiation in both directions', async () => {
    const json = await request(server).get('/?format=json').set('Accept', 'text/html');
    expect(json.type).toBe('application/json');

    const html = await request(server).get('/?format=html').set('Accept', '*/*');
    expect(html.type).toBe('text/html');
  });

  it('publishes exactly the resources mounted under the API prefix', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    const published: string[] = res.body.api.resources.map((r: { path: string }) => r.path);
    expect(published).toEqual(API_RESOURCES.map((r) => `${API_PREFIX}${r.path}`));
  });

  it('files every resource under a known display category', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    const ids = new Set<string>(API_CATEGORIES.map((c) => c.id));
    const rows: Array<{ path: string; category: string }> = res.body.api.resources;
    // A category that isn't in API_CATEGORIES still renders, under "Other" — but it is
    // a typo, not a decision, so fail here rather than ship an "Other" heading.
    expect(rows.filter((r) => !ids.has(r.category))).toEqual([]);
  });

  it('renders one catalog group per category that has resources', async () => {
    const res = await request(server).get('/?format=html');
    const used = new Set(API_RESOURCES.map((r) => r.category));
    for (const c of API_CATEGORIES) {
      const expected = used.has(c.id);
      expect({ id: c.id, rendered: res.text.includes(`id="cat-${c.id}"`) }).toEqual({
        id: c.id,
        rendered: expected,
      });
    }
  });

  it('marks every sign-in and probe surface as unauthenticated', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    const open = res.body.api.resources
      .filter((r: { auth: boolean }) => !r.auth)
      .map((r: { path: string }) => r.path);
    // `/public/certificates` is the QR-code check on a printed certificate: read-only, keyed by
    // an unguessable token, and it hides unsigned certificates.
    expect(open).toEqual([`${API_PREFIX}/auth`, `${API_PREFIX}/system`, `${API_PREFIX}/public/certificates`]);
  });

  it('keeps the legacy rel→path link map in sync with the enabled endpoints', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    // The probes are always on, whatever ENABLE_DOCS is set to for this run.
    expect(res.body.links).toMatchObject({
      api: API_PREFIX,
      health: '/healthz',
      ready: '/readyz',
      metrics: '/metrics',
    });

    type Endpoint = { rel: string; path: string; enabled: boolean };
    const endpoints: Endpoint[] = res.body.endpoints;
    // `links` is the enabled subset of `endpoints` — nothing more, nothing less.
    expect(res.body.links).toEqual(
      Object.fromEntries(endpoints.filter((e) => e.enabled).map((e) => [e.rel, e.path])),
    );
    // Config-gated endpoints stay described even when switched off.
    expect(endpoints.map((e) => e.rel)).toEqual(
      expect.arrayContaining(['api', 'docs', 'openapi', 'health', 'ready', 'metrics']),
    );
  });

  it('resolves every enabled link it advertises', async () => {
    const res = await request(server).get('/').set('Accept', '*/*');
    const paths: string[] = Object.values(res.body.links);
    for (const path of paths) {
      const hit = await request(server).get(path).set('Accept', 'application/json');
      // Only 404 fails this: 401/403 mean the route exists but is guarded, and /readyz
      // answers 503 (logging a Prisma connection error) when no database is reachable.
      // Either way the link resolves, which is the whole claim under test.
      expect({ path, status: hit.status }).not.toMatchObject({ path, status: 404 });
    }
  });

  it('serves an index at the advertised API base', async () => {
    const res = await request(server).get(API_PREFIX).set('Accept', '*/*');
    expect(res.status).toBe(200);
    expect(res.body.base).toBe(API_PREFIX);
    expect(res.body.version).toBe('v1');
    expect(res.body.resources).toHaveLength(API_RESOURCES.length);
  });

  it('marks the index uncacheable and unindexable', async () => {
    const res = await request(server).get('/').set('Accept', 'text/html');
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-robots-tag']).toContain('noindex');
  });

  it('answers /favicon.ico instead of falling through to the 404 handler', async () => {
    const res = await request(server).get('/favicon.ico');
    expect(res.status).toBe(204);
  });

  it('escapes interpolated values rather than reflecting markup into the page', async () => {
    const res = await request(server)
      .get('/?format=html')
      .set('X-Request-Id', '"><script>alert(1)</script>');
    expect(res.status).toBe(200);
    expect(res.text).not.toContain('<script>alert(1)</script>');
  });
});
