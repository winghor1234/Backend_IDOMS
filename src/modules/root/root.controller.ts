import os from 'node:os';
import type { Request, Response } from 'express';
import { env } from '@/config/env';
import { API_PREFIX } from '@/config/constants';
import { API_CATEGORIES, describeResources } from '@/api';
import {
  renderRootPage,
  type RootCategory,
  type RootFact,
  type RootLink,
  type RootPageModel,
  type RootResource,
} from '@/modules/root/root.page';

/** Wall-clock instant this process came up — stable across requests, unlike uptime. */
const STARTED_AT = new Date(Date.now() - Math.floor(process.uptime() * 1000)).toISOString();

/** Hosts are attacker-controlled headers; only reflect one that looks like a host. */
const HOST_RE = /^[A-Za-z0-9._\-[\]]+(:\d{1,5})?$/;

/**
 * Absolute base URL of this deployment, used to build copy-paste snippets. Falls back to
 * the configured port when the Host header is absent or malformed, so the page never
 * echoes junk from a spoofed request. `trust proxy` is on, so `req.protocol` is correct
 * behind Cloudflare.
 */
function resolveOrigin(req: Request): string {
  const host = req.get('host');
  if (host && HOST_RE.test(host)) return `${req.protocol}://${host}`;
  return `http://localhost:${env.PORT}`;
}

/** Collapse a long allow-list so one diagnostics cell can't dominate the grid. */
function summarize(items: readonly string[], max = 3): string {
  if (items.length === 0) return 'none';
  if (items.length <= max) return items.join(', ');
  return `${items.slice(0, max).join(', ')} +${items.length - max} more`;
}

/** Format seconds as a compact human duration (`15m`, `7d`, `1h 30m`). */
function duration(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const parts = [d && `${d}d`, h && `${h}h`, m && `${m}m`].filter(Boolean) as string[];
  return parts.length ? parts.join(' ') : `${seconds}s`;
}

/**
 * Non-secret operational settings, for the dev-only diagnostics panel. NEVER returned in
 * production: knowing the exact rate limit, token lifetimes, storage layout and CORS
 * allow-list is reconnaissance an unauthenticated caller has no business getting from the
 * front door.
 */
function buildRuntime(): RootFact[] {
  if (env.isProd) return [];

  // Deliberately no pid, platform or RSS here: the header chips already carry those
  // three, and printing them twice on one page invites the reader to hunt for a
  // difference between two numbers that come from the same call.
  const facts: RootFact[] = [
    { k: 'Host', v: os.hostname() },
    { k: 'Port', v: String(env.PORT) },
    { k: 'Log level', v: env.LOG_LEVEL },
    { k: 'API docs', v: env.docsEnabled ? 'enabled' : 'disabled (ENABLE_DOCS=false)' },
    { k: 'Access token TTL', v: duration(env.accessTtlSec) },
    { k: 'Refresh token TTL', v: duration(env.refreshTtlSec) },
    { k: 'Global rate limit', v: `${env.RATE_LIMIT_GLOBAL_PER_MINUTE} req/min` },
    { k: 'Body limit', v: '1 MB (2 MB on the print surface)' },
    {
      k: 'Storage',
      v:
        env.STORAGE_DRIVER === 's3'
          ? `s3 · ${env.S3_BUCKET ?? 'unset'} (${env.S3_REGION})`
          : `local · ${env.UPLOAD_DIR}`,
    },
    {
      k: 'Uploads',
      v: `max ${env.UPLOAD_MAX_SIZE_MB} MB · ${env.UPLOAD_ALLOWED_MIME.length} MIME types`,
    },
    { k: 'Mail provider', v: env.mailProvider },
    { k: 'Web app', v: env.WEB_BASE_URL },
    { k: `CORS origins (${env.ALLOWED_ORIGINS.length})`, v: summarize(env.ALLOWED_ORIGINS) },
  ];

  if (env.STORAGE_DRIVER === 'local') {
    facts.push({ k: 'Uploads mount', v: '/uploads' });
  }
  return facts;
}

/**
 * Publicly reachable endpoints, reflecting current config. Config-gated entries stay in
 * the list with `enabled: false` and a hint rather than disappearing — an endpoint that
 * exists but is switched off is more useful to describe than to hide.
 */
function buildLinks(): RootLink[] {
  return [
    {
      rel: 'api',
      label: 'API v1',
      path: API_PREFIX,
      description: 'Versioned REST API root — every resource endpoint lives under here.',
      enabled: true,
      kind: 'service',
    },
    {
      rel: 'docs',
      label: 'API Docs',
      path: '/docs',
      description: 'Interactive Swagger UI generated from the request schemas.',
      enabled: env.docsEnabled,
      kind: 'service',
      hint: 'Swagger UI is off in production. Set ENABLE_DOCS=true and restart to publish it.',
    },
    {
      rel: 'openapi',
      label: 'OpenAPI Spec',
      path: '/openapi.json',
      description: 'Machine-readable OpenAPI 3 document — import it into Postman or Insomnia.',
      enabled: env.docsEnabled,
      kind: 'service',
      hint: 'Served alongside the docs. Set ENABLE_DOCS=true and restart.',
    },
    {
      rel: 'health',
      label: 'Liveness',
      path: '/healthz',
      description: 'Cheap process-up probe. Returns 200 whenever the server is running.',
      enabled: true,
      kind: 'service',
    },
    {
      rel: 'ready',
      label: 'Readiness',
      path: '/readyz',
      description: 'Dependency probe — 200 only while the database is reachable.',
      enabled: true,
      kind: 'service',
    },
    {
      rel: 'metrics',
      label: 'Metrics',
      path: '/metrics',
      description: 'Prometheus metrics exposition for scraping.',
      enabled: true,
      kind: 'service',
    },
  ];
}

/**
 * The display groups the catalog is rendered under. Widened from the `as const` literal
 * so the page stays a plain view with no dependency on `@/api`.
 */
function buildCategories(): RootCategory[] {
  return API_CATEGORIES.map((c) => ({ id: c.id, label: c.label, description: c.description }));
}

/** The mounted /api/v1 routers, straight from the catalog `src/api.ts` builds from. */
function buildResources(): RootResource[] {
  return describeResources().map((r) => ({
    label: r.name,
    path: r.path,
    description: r.description,
    auth: r.auth,
    category: r.category,
  }));
}

/**
 * Sibling frontend apps, dev-only. Their prod subdomains exist in ALLOWED_ORIGINS but the
 * subdomain→app mapping there isn't unambiguous enough to surface as a labelled link (e.g.
 * `manage.` vs `vender.` vs `admin.`), so this stays scoped to the well-known local ports
 * documented in the root CLAUDE.md rather than guessing at production URLs.
 */
function buildApps(): RootLink[] {
  if (!env.isDev) return [];

  return [
    {
      rel: 'vendor-portal',
      label: 'Admin Portal',
      path: 'http://localhost:3100',
      description: 'Org owner/staff back-office — users, roles, branches, settings and usage.',
      enabled: true,
      kind: 'app',
    },
    {
      rel: 'platform-console',
      label: 'Platform Console',
      path: 'http://localhost:3104',
      description: 'Internal staff console — organizations, members, notification settings and usage.',
      enabled: true,
      kind: 'app',
    },
    {
      rel: 'landing',
      label: 'Landing Site',
      path: 'http://localhost:3106',
      description: 'Public marketing front door — product and sign-up.',
      enabled: true,
      kind: 'app',
    },
  ];
}

export const rootController = {
  /**
   * Service index for `GET /`. Content-negotiated: browsers get a system-info
   * landing page; programmatic clients (curl, or fetch with a wildcard Accept
   * header) get a JSON index. `?format=json|html` forces either representation.
   */
  index(req: Request, res: Response): void {
    const links = buildLinks();
    const resources = buildResources();
    const enabled = links.filter((l) => l.enabled);

    const model: RootPageModel = {
      service: env.APP_NAME,
      version: env.APP_VERSION,
      status: 'operational',
      environment: env.NODE_ENV,
      node: process.version,
      pid: process.pid,
      memoryMb: Math.round(process.memoryUsage().rss / (1024 * 1024)),
      platform: process.platform,
      arch: process.arch,
      uptimeSeconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      startedAt: STARTED_AT,
      requestId: req.id ? String(req.id) : '—',
      apiBase: API_PREFIX,
      origin: resolveOrigin(req),
      links,
      resources,
      categories: buildCategories(),
      runtime: buildRuntime(),
      apps: buildApps(),
    };

    // The landing page embeds live uptime and a per-request timestamp — a shared cache
    // (the production hosts sit behind Cloudflare) holding either would serve nonsense.
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');

    const format = typeof req.query.format === 'string' ? req.query.format : '';
    // With ['json', 'html'], a browser (explicit text/html, q=1) still resolves to
    // 'html', while a bare `Accept: */*` resolves to the first offer — JSON.
    const wantsJson =
      format === 'json' || (format !== 'html' && req.accepts(['json', 'html']) === 'json');

    if (wantsJson) {
      res.json({
        service: model.service,
        version: model.version,
        status: model.status,
        environment: model.environment,
        node: model.node,
        uptime_seconds: model.uptimeSeconds,
        started_at: model.startedAt,
        timestamp: model.timestamp,
        api: {
          base: model.apiBase,
          version: 'v1',
          resources: describeResources(),
        },
        // Kept as a flat rel→path map of the ENABLED links for backwards compatibility;
        // `endpoints` carries the detail (method, availability) new clients want.
        links: Object.fromEntries(enabled.map((l) => [l.rel, l.path])),
        endpoints: links.map((l) => ({
          rel: l.rel,
          label: l.label,
          path: l.path,
          method: 'GET',
          enabled: l.enabled,
          description: l.description,
        })),
        ...(env.isProd
          ? {}
          : { runtime: Object.fromEntries(model.runtime.map((f) => [f.k, f.v])) }),
      });
      return;
    }

    res.type('html').send(renderRootPage(model));
  },
};
