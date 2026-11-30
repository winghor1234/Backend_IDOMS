/**
 * Server-rendered landing page for `GET /`. Self-contained (inline CSS + a tiny
 * progressive-enhancement script, no external assets), theme-aware, and safe to
 * serve with helmet's CSP off. All dynamic values come from the controller; every
 * interpolated string is HTML-escaped.
 *
 * Visual language mirrors the CI tokens in nafri-portal/src/styles/globals.css
 * (flame orange on black/white ink-on-paper) rather than a generic dev-tool theme, since this
 * is the first thing anyone sees hitting the bare API host.
 */

/** A publicly reachable endpoint, shown as a card and listed in the JSON index. */
export interface RootLink {
  /** Machine key used in the JSON `links` map. */
  rel: string;
  /** Human title for the HTML card. */
  label: string;
  path: string;
  description: string;
  /**
   * Configured off (e.g. docs when the flag is clear) — rendered dimmed with `hint`
   * instead of disappearing, so a gated endpoint stays discoverable.
   */
  enabled: boolean;
  /** Shown in place of the description when `enabled` is false. */
  hint?: string;
  /**
   * Which card family this belongs to. Drives the accent colour and the glyph, so an
   * infra probe on this origin never reads the same as a link to a whole other app —
   * and, for `app`, the new-tab target: those are the only links that leave this origin.
   */
  kind: 'service' | 'app';
}

/** One mounted `/api/v1` resource, rendered in the API catalog. */
export interface RootResource {
  label: string;
  /** Absolute path, already prefixed with the API base. */
  path: string;
  description: string;
  /** Drives the "Token" / "Public" badge and the auth filter. */
  auth: boolean;
  /** Matches a `RootCategory.id` — decides which group the row is rendered under. */
  category: string;
}

/** A display group for the resource catalog, rendered in the order given. */
export interface RootCategory {
  id: string;
  label: string;
  description: string;
}

/** A non-secret runtime setting, shown outside production only. */
export interface RootFact {
  k: string;
  v: string;
}

/** One entry in the sticky section nav. */
interface TocEntry {
  id: string;
  label: string;
}

/** Everything the landing page renders. Built once per request in the controller. */
export interface RootPageModel {
  service: string;
  version: string;
  status: string;
  environment: string;
  node: string;
  pid: number;
  memoryMb: number;
  platform: string;
  arch: string;
  uptimeSeconds: number;
  timestamp: string;
  /** Wall-clock boot instant — stable across requests, unlike uptime. */
  startedAt: string;
  /** Correlation id of the request that rendered the page. */
  requestId: string;
  apiBase: string;
  /** Absolute base URL of this deployment, used to build copy-paste snippets. */
  origin: string;
  links: RootLink[];
  /** The mounted /api/v1 routers, straight from the `API_RESOURCES` catalog. */
  resources: RootResource[];
  /** Display groups for `resources`, in render order. */
  categories: RootCategory[];
  /** Empty in production — see the controller for what is and isn't disclosed. */
  runtime: RootFact[];
  /** Sibling frontend apps — populated for local development only (see controller). */
  apps: RootLink[];
}

/** HTML-escape a value for safe interpolation into text/attribute contexts. */
function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * One glyph per card family. A route, a probe on this origin and a link to another app
 * used to share a single template and differ only by a generic arrow; the icon plus the
 * accent bar in the CSS is what tells them apart now.
 */
const ICON_SERVICE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 12h4l2.5-7 4 14L15 12h7"/></svg>';
const ICON_APP =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13 3h8v8M21 3l-9.5 9.5"/><path d="M19 14.5V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h4.5"/></svg>';
const ICON_COPY =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15.5V5a2 2 0 0 1 2-2h9.5"/></svg>';
const ICON_DONE =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m4.5 12.5 5 5 10-11"/></svg>';

/** Compact copy control used on every path chip — icon-only so 39 of them stay quiet. */
function copyButton(value: string, what: string): string {
  return `<button class="icon-btn" type="button" data-copy="${esc(value)}" aria-label="Copy ${esc(what)}" title="Copy ${esc(what)}">${ICON_COPY}</button>`;
}

function renderCards(links: RootLink[]): string {
  return links
    .map((l) => {
      // The card is a <div> holding a stretched <a>, not an <a> itself: it now carries a
      // copy button, and a <button> nested inside an <a> is invalid markup. The overlay
      // in `.card-link::after` keeps the whole card clickable exactly as before.
      const title = l.enabled
        ? `<a class="card-link" href="${esc(l.path)}"${l.kind === 'app' ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(l.label)}</a>`
        : `<span class="card-link">${esc(l.label)}</span>`;
      const mark = l.enabled
        ? `<span class="card-icon" aria-hidden="true">${l.kind === 'app' ? ICON_APP : ICON_SERVICE}</span>`
        : '<span class="off">Disabled</span>';
      return `<div class="card card--${l.kind}${l.enabled ? '' : ' is-off'}">
          <div class="card-top">${title}${mark}</div>
          <div class="path-row">
            <span class="path">${esc(l.path)}</span>
            ${copyButton(l.path, l.label)}
          </div>
          <p class="desc">${esc(l.enabled ? l.description : (l.hint ?? l.description))}</p>
        </div>`;
    })
    .join('');
}

function renderResourceRow(r: RootResource): string {
  const haystack = `${r.label} ${r.path} ${r.description}`.toLowerCase();
  return `
        <li class="res" data-search="${esc(haystack)}" data-auth="${r.auth ? 'token' : 'public'}">
          <div class="res-top">
            <span class="res-label">${esc(r.label)}</span>
            <span class="badge ${r.auth ? 'badge-lock' : 'badge-open'}">${r.auth ? 'Token' : 'Public'}</span>
          </div>
          <div class="path-row">
            <code class="res-path">${esc(r.path)}</code>
            ${copyButton(r.path, r.path)}
          </div>
          <p class="desc">${esc(r.description)}</p>
        </li>`;
}

/**
 * The catalog, grouped. 27 near-identical rows in one flat list is a wall — the reader
 * has no way to tell "the four routers I care about" from the twenty-three they don't.
 * Grouping is display only: `API_RESOURCES` stays in mount order, which is load-bearing.
 *
 * Anything whose category isn't in `categories` still renders, under "Other" — a row
 * silently vanishing from the published index would be worse than an ugly heading.
 */
function renderResources(resources: RootResource[], categories: RootCategory[]): string {
  const groups = categories.map((c) => ({
    ...c,
    rows: resources.filter((r) => r.category === c.id),
  }));
  const known = new Set(categories.map((c) => c.id));
  const orphans = resources.filter((r) => !known.has(r.category));
  if (orphans.length > 0) {
    groups.push({ id: 'other', label: 'Other', description: 'Uncategorized.', rows: orphans });
  }

  return groups
    .filter((g) => g.rows.length > 0)
    .map(
      (g) => `
      <section class="res-group" id="cat-${esc(g.id)}" data-group="${esc(g.id)}">
        <div class="res-group-head">
          <h3>${esc(g.label)}</h3>
          <span class="res-group-count"><span class="n">${g.rows.length}</span> of ${g.rows.length}</span>
        </div>
        <p class="res-group-note">${esc(g.description)}</p>
        <ul class="res-rows">${g.rows.map(renderResourceRow).join('')}</ul>
      </section>`,
    )
    .join('');
}

function renderFacts(facts: RootFact[]): string {
  if (facts.length === 0) return '';
  return `
    <section class="section" id="runtime">
      <h2>Runtime configuration</h2>
      <p class="section-note">Effective settings for this process. Shown outside production only.</p>
      <dl class="facts">
        ${facts.map((f) => `<div class="fact"><dt>${esc(f.k)}</dt><dd>${esc(f.v)}</dd></div>`).join('')}
      </dl>
    </section>`;
}

/** Sticky nav entries — only for sections this render actually emits. */
function buildToc(model: RootPageModel): TocEntry[] {
  const toc: TocEntry[] = [
    { id: 'quick-start', label: 'Quick start' },
    { id: 'resources', label: 'Resources' },
    { id: 'endpoints', label: 'Service endpoints' },
  ];
  if (model.apps.length > 0) toc.push({ id: 'applications', label: 'Applications' });
  if (model.runtime.length > 0) toc.push({ id: 'runtime', label: 'Runtime' });
  return toc;
}

/** Env badge tone: production reads as the loudest, most deliberate color. */
function envTone(environment: string): 'prod' | 'staging' | 'dev' | 'test' {
  if (environment === 'production') return 'prod';
  if (environment === 'staging') return 'staging';
  if (environment === 'test') return 'test';
  return 'dev';
}

export function renderRootPage(model: RootPageModel): string {
  const tone = envTone(model.environment);
  const toc = buildToc(model);
  const origin = model.origin;
  const snippetProbe = `curl -s ${origin}/readyz`;
  const snippetIndex = `curl -s -H 'Accept: application/json' ${origin}/`;
  const snippetLogin = `curl -s -X POST ${origin}${model.apiBase}/auth/login \\
  -H 'Content-Type: application/json' \\
  -d '{"email":"owner@demo.test","password":"Password123"}'`;
  const snippetCall = `curl -s ${origin}${model.apiBase}/me \\
  -H "Authorization: Bearer $ACCESS_TOKEN"`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex" />
<meta name="theme-color" content="#f54a00" />
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><path fill="%23f54a00" d="M16 2c1 6-3 8-3 12a3 3 0 0 0 6 0c0-1.2-.4-2-1-2.8 3 1 5 4.4 5 7.8a7 7 0 1 1-14 0c0-5 4-8 4-12 0-2-1-3.5-1-5 1.6.6 3 2 4 5z"/></svg>',
  )}" />
<title>${esc(model.service)} &middot; System Info</title>
<script>
  // Applied before first paint so a stored preference never flashes the other theme.
  try {
    var t = localStorage.getItem('nafri.root.theme');
    if (t === 'dark' || t === 'light') document.documentElement.setAttribute('data-theme', t);
  } catch (e) {}
</script>
<style>
  :root {
    /* NAFRI CI — light (source of truth: nafri-portal/src/styles/globals.css) */
    --brand: #f54a00; --brand-deep: #c23a00; --brand-bright: #ff6a2a;
    /* ink-2/ink-3 are the two secondary text weights. Both are measured against
       --paper-2, the darkest surface they ever sit on: ~8.9:1 and ~4.8:1, so the
       smaller of the two still clears WCAG AA for body text. They were 0.6/0.4,
       which put every uppercase label, badge and note at ~2.8:1 — below even the
       large-text threshold. Lighten them again only with a contrast check. */
    --ink: #000000; --ink-2: rgba(0,0,0,0.72); --ink-3: rgba(0,0,0,0.56);
    --paper: #ffffff; --paper-2: #f4f4f4; --paper-3: #e8e8e8;
    --line: rgba(0,0,0,0.12); --line-strong: rgba(0,0,0,0.18);
    --ok: oklch(0.62 0.13 150); --warn: oklch(0.6 0.16 70); --stop: oklch(0.58 0.18 27);
    /* Fill colours are too light to double as text on their own soft backgrounds;
       the -ink pair is the same hue dropped to an AA-passing lightness. */
    --ok-ink: oklch(0.45 0.13 150); --warn-ink: oklch(0.45 0.13 70); --stop-ink: oklch(0.47 0.18 27);
    --stop-soft: color-mix(in oklab, var(--stop) 12%, var(--paper));
    /* One accent per card family, so a route, a probe and another app never read alike. */
    --accent-route: oklch(0.5 0.19 40);
    --accent-probe: oklch(0.48 0.12 235);
    --accent-app: oklch(0.48 0.17 295);
    --ok-soft: color-mix(in oklab, var(--ok) 14%, transparent);
    --brand-soft: color-mix(in oklab, var(--brand) 10%, transparent);
    --link: var(--brand-deep); --link-soft: color-mix(in oklab, var(--brand) 8%, var(--paper));
    --radius: 14px;
    --mono: ui-monospace, SFMono-Regular, "SF Mono", Menlo, Consolas, monospace;
    --sans: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    --e1: 0 1px 2px rgba(0,0,0,0.06), 0 1px 1px rgba(0,0,0,0.04);
    --e2: 0 4px 14px rgba(0,0,0,0.08), 0 1px 3px rgba(0,0,0,0.05);
  }
  /* Dark palette, defined twice: once for the OS preference (unless the visitor pinned
     light) and once for an explicit toggle, so the button wins in both directions. */
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --ink: #ffffff; --ink-2: rgba(255,255,255,0.72); --ink-3: rgba(255,255,255,0.52);
      --paper: #000000; --paper-2: #141414; --paper-3: #1f1f1f;
      --ok-ink: oklch(0.8 0.14 150); --warn-ink: oklch(0.82 0.14 75); --stop-ink: oklch(0.75 0.17 25);
      --stop-soft: color-mix(in oklab, var(--stop) 20%, var(--paper));
      --accent-route: oklch(0.78 0.17 45);
      --accent-probe: oklch(0.78 0.11 225);
      --accent-app: oklch(0.78 0.14 300);
      --line: rgba(255,255,255,0.14); --line-strong: rgba(255,255,255,0.2);
      --brand: #ff6a2a;
      --ok: oklch(0.7 0.14 150); --warn: oklch(0.75 0.15 70); --stop: oklch(0.65 0.19 25);
      --ok-soft: color-mix(in oklab, var(--ok) 16%, transparent);
      --brand-soft: color-mix(in oklab, var(--brand) 16%, transparent);
      --link: var(--brand); --link-soft: color-mix(in oklab, var(--brand) 14%, var(--paper));
      --e1: 0 1px 2px rgba(0,0,0,0.5), 0 1px 1px rgba(0,0,0,0.4);
      --e2: 0 4px 14px rgba(0,0,0,0.55), 0 1px 3px rgba(0,0,0,0.4);
    }
  }
  :root[data-theme="dark"] {
    --ink: #ffffff; --ink-2: rgba(255,255,255,0.72); --ink-3: rgba(255,255,255,0.52);
    --paper: #000000; --paper-2: #141414; --paper-3: #1f1f1f;
    --ok-ink: oklch(0.8 0.14 150); --warn-ink: oklch(0.82 0.14 75); --stop-ink: oklch(0.75 0.17 25);
    --stop-soft: color-mix(in oklab, var(--stop) 20%, var(--paper));
    --accent-route: oklch(0.78 0.17 45);
    --accent-probe: oklch(0.78 0.11 225);
    --accent-app: oklch(0.78 0.14 300);
    --line: rgba(255,255,255,0.14); --line-strong: rgba(255,255,255,0.2);
    --brand: #ff6a2a;
    --ok: oklch(0.7 0.14 150); --warn: oklch(0.75 0.15 70); --stop: oklch(0.65 0.19 25);
    --ok-soft: color-mix(in oklab, var(--ok) 16%, transparent);
    --brand-soft: color-mix(in oklab, var(--brand) 16%, transparent);
    --link: var(--brand); --link-soft: color-mix(in oklab, var(--brand) 14%, var(--paper));
    --e1: 0 1px 2px rgba(0,0,0,0.5), 0 1px 1px rgba(0,0,0,0.4);
    --e2: 0 4px 14px rgba(0,0,0,0.55), 0 1px 3px rgba(0,0,0,0.4);
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; }
  body {
    font-family: var(--sans); color: var(--ink); line-height: 1.5;
    background:
      radial-gradient(1100px 560px at 50% -10%, var(--brand-soft), transparent 62%),
      var(--paper);
    background-attachment: fixed; min-height: 100vh;
    -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility;
  }
  .wrap { max-width: 900px; margin: 0 auto; padding: 64px 24px 56px; }
  .top-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .badges { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .status {
    display: inline-flex; align-items: center; gap: 8px; padding: 6px 13px;
    border: 1px solid var(--line); background: var(--ok-soft); color: var(--ok-ink);
    border-radius: 999px; font-size: 13px; font-weight: 600; letter-spacing: .01em;
  }
  .dot {
    width: 8px; height: 8px; border-radius: 50%; background: var(--ok);
    animation: pulse 2.4s infinite;
  }
  @keyframes pulse {
    0% { box-shadow: 0 0 0 0 var(--ok-soft); }
    70% { box-shadow: 0 0 0 8px transparent; }
    100% { box-shadow: 0 0 0 0 transparent; }
  }
  .status.is-down { background: var(--stop-soft); color: var(--stop-ink); }
  .status.is-down .dot { background: var(--stop-ink); animation: none; }
  .env-badge {
    display: inline-flex; align-items: center; gap: 6px; padding: 6px 13px;
    border-radius: 999px; font-size: 12.5px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase;
  }
  .env-badge.prod { background: var(--brand); color: #fff; box-shadow: 0 6px 16px -6px color-mix(in oklab, var(--brand) 55%, transparent); }
  .env-badge.staging { background: color-mix(in oklab, var(--warn) 18%, transparent); color: var(--warn-ink); border: 1px solid color-mix(in oklab, var(--warn) 40%, transparent); }
  .env-badge.dev { background: var(--paper-2); color: var(--ink-2); border: 1px solid var(--line); }
  .env-badge.test { background: var(--paper-2); color: var(--ink-2); border: 1px dashed var(--line-strong); }
  .brand-row { display: flex; align-items: center; gap: 10px; margin-top: 24px; }
  .brand-mark {
    width: 34px; height: 34px; border-radius: 10px; display: flex; align-items: center; justify-content: center;
    background: var(--brand); color: #fff; flex-shrink: 0; box-shadow: var(--e2);
  }
  h1 { font-size: 36px; line-height: 1.08; margin: 0; letter-spacing: -.02em; font-weight: 700; }
  .tagline { color: var(--ink-2); font-size: 14px; margin: 6px 0 0; }
  .sub { color: var(--ink-2); font-size: 14.5px; margin: 14px 0 0; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .sub .mono { color: var(--ink); }
  .copy-btn {
    font: inherit; font-size: 11.5px; font-weight: 600; letter-spacing: .02em; cursor: pointer;
    border: 1px solid var(--line); background: var(--paper-2); color: var(--ink-2);
    border-radius: 6px; padding: 3px 9px; transition: color .15s ease, border-color .15s ease;
  }
  .copy-btn:hover { color: var(--link); border-color: var(--line-strong); }
  .meta { display: flex; flex-wrap: wrap; gap: 10px; margin: 28px 0 4px; }
  .chip {
    display: flex; flex-direction: column; gap: 3px; padding: 11px 15px;
    background: var(--paper-2); border: 1px solid var(--line); border-radius: 12px; min-width: 100px;
  }
  .chip .k { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); }
  .chip .v { font-size: 14px; font-weight: 600; font-family: var(--mono); }
  .section { margin-top: 44px; scroll-margin-top: 74px; }
  .section h2 {
    font-size: 12px; text-transform: uppercase; letter-spacing: .09em;
    color: var(--ink-2); margin: 0 0 14px; font-weight: 600;
  }
  .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(244px, 1fr)); gap: 12px; }
  .card {
    position: relative; background: var(--paper-2);
    border: 1px solid var(--line); border-left: 3px solid var(--accent);
    border-radius: var(--radius); padding: 15px 15px 17px;
    transition: border-color .15s ease, background .15s ease, transform .15s ease, box-shadow .15s ease;
  }
  .card--service { --accent: var(--accent-probe); }
  .card--app { --accent: var(--accent-app); }
  .card:hover { background: var(--paper-3); transform: translateY(-2px); box-shadow: var(--e2); }
  .card-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
  .card-link { font-weight: 600; font-size: 15px; color: inherit; text-decoration: none; }
  /* The title link stretches over the whole card, so the card stays a single click
     target now that it is a <div> rather than an <a>. The copy button re-raises itself
     above this overlay; everything else inside the card stays part of the link. */
  a.card-link::after { content: ''; position: absolute; inset: 0; border-radius: inherit; }
  a.card-link:focus-visible::after { outline: 2px solid var(--brand); outline-offset: 2px; }
  .card-icon { display: flex; flex-shrink: 0; color: var(--accent); }
  .card-icon svg { width: 15px; height: 15px; }
  .card .desc { margin: 10px 0 0; color: var(--ink-2); font-size: 13px; line-height: 1.45; }
  .card.is-off { opacity: .72; --accent: var(--line-strong); }
  .card.is-off:hover { background: var(--paper-2); transform: none; box-shadow: none; }
  .card .off {
    font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase;
    color: var(--ink-2); border: 1px dashed var(--line-strong); border-radius: 999px; padding: 1px 7px;
  }
  /* Shared by the resource rows and the cards: a path chip plus its copy button. */
  .path-row { display: flex; align-items: center; gap: 5px; margin-top: 9px; }
  .path, .res-path {
    display: inline-block; min-width: 0; font-family: var(--mono); font-size: 12.5px;
    color: var(--link); background: var(--link-soft); padding: 2px 8px; border-radius: 6px;
    overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .icon-btn {
    display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
    width: 24px; height: 24px; padding: 0; cursor: pointer; position: relative; z-index: 1;
    background: transparent; border: 1px solid transparent; border-radius: 6px;
    color: var(--ink-3); opacity: .5;
    transition: opacity .15s ease, color .15s ease, border-color .15s ease;
  }
  .icon-btn svg { width: 13px; height: 13px; }
  .card:hover .icon-btn, .res:hover .icon-btn, .icon-btn:focus-visible { opacity: 1; }
  .icon-btn:hover { opacity: 1; color: var(--link); border-color: var(--line); background: var(--paper); }
  .icon-btn:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  .icon-btn.is-done { opacity: 1; color: var(--ok-ink); }
  .res-list { display: grid; gap: 26px; }
  .res-group { scroll-margin-top: 74px; }
  .res-group-head { display: flex; align-items: baseline; justify-content: space-between; gap: 10px; }
  .res-group-head h3 { margin: 0; font-size: 14.5px; font-weight: 700; letter-spacing: -.005em; }
  .res-group-count { font-family: var(--mono); font-size: 11.5px; color: var(--ink-3); white-space: nowrap; }
  .res-group-note { margin: 3px 0 11px; color: var(--ink-3); font-size: 12.5px; }
  .res-rows { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
  .res {
    position: relative; background: var(--paper-2);
    border: 1px solid var(--line); border-left: 3px solid var(--accent-route);
    border-radius: var(--radius); padding: 13px 15px 15px;
  }
  .res-top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .res-label { font-weight: 600; font-size: 14.5px; }
  .res .desc { margin: 9px 0 0; color: var(--ink-2); font-size: 13px; line-height: 1.45; }
  .badge {
    font-size: 10.5px; font-weight: 700; letter-spacing: .05em; text-transform: uppercase;
    border-radius: 999px; padding: 2px 8px; white-space: nowrap;
  }
  .badge-lock { background: var(--paper-3); color: var(--ink-2); border: 1px solid var(--line-strong); }
  .badge-open { background: var(--ok-soft); color: var(--ok-ink); border: 1px solid color-mix(in oklab, var(--ok) 45%, transparent); }
  .section-note { color: var(--ink-3); font-size: 13px; margin: -6px 0 14px; }
  .section-head { display: flex; align-items: flex-end; justify-content: space-between; gap: 14px; flex-wrap: wrap; }
  .controls { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; margin-bottom: 14px; }
  .chips { display: flex; gap: 5px; }
  .chip-btn {
    font: inherit; font-size: 12px; font-weight: 600; cursor: pointer;
    background: transparent; color: var(--ink-2); border: 1px solid var(--line);
    border-radius: 999px; padding: 5px 11px;
  }
  .chip-btn:hover { color: var(--ink); border-color: var(--line-strong); }
  .chip-btn[aria-pressed="true"] { background: var(--brand); color: #fff; border-color: transparent; }
  .chip-btn:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
  .filter { position: relative; display: flex; align-items: center; }
  .filter input {
    font: inherit; font-size: 13px; color: var(--ink); background: var(--paper-2);
    border: 1px solid var(--line); border-radius: 9px; padding: 7px 34px 7px 12px; min-width: 210px;
  }
  .filter input:focus { outline: 2px solid var(--brand); outline-offset: 1px; border-color: transparent; }
  .filter kbd {
    position: absolute; right: 9px; font-family: var(--mono); font-size: 11px; color: var(--ink-3);
    border: 1px solid var(--line); border-radius: 4px; padding: 0 5px; pointer-events: none;
  }
  .res-empty { color: var(--ink-3); font-size: 13px; padding: 14px 2px; }
  /* Sticky section nav. The page is long enough that the only way back to a section
     used to be a manual scroll; the scroll-margin-top on every target keeps the heading
     clear of this bar when a link jumps to it. */
  .toc-sentinel { height: 1px; margin-top: 26px; }
  .toc {
    position: sticky; top: 0; z-index: 5; margin: 0 -24px; padding: 9px 24px;
    display: flex; gap: 4px; overflow-x: auto; scrollbar-width: none;
    background: color-mix(in oklab, var(--paper) 84%, transparent);
    backdrop-filter: saturate(1.5) blur(10px); -webkit-backdrop-filter: saturate(1.5) blur(10px);
    border-bottom: 1px solid transparent; transition: border-color .15s ease;
  }
  .toc::-webkit-scrollbar { display: none; }
  .toc.is-stuck { border-bottom-color: var(--line); }
  .toc a {
    flex-shrink: 0; text-decoration: none; color: var(--ink-2); font-size: 12.5px; font-weight: 600;
    padding: 5px 11px; border-radius: 999px; white-space: nowrap; border: 1px solid transparent;
  }
  .toc a:hover { color: var(--ink); background: var(--paper-2); }
  .toc a[aria-current="true"] {
    color: var(--link); background: var(--link-soft);
    border-color: color-mix(in oklab, var(--brand) 24%, transparent);
  }
  /* Degraded state, loud. The footer dot alone was easy to scroll past. */
  .alert {
    display: flex; align-items: flex-start; gap: 11px; margin-top: 22px;
    padding: 13px 15px; border-radius: var(--radius); font-size: 13.5px; line-height: 1.45;
    background: var(--stop-soft); color: var(--stop-ink);
    border: 1px solid color-mix(in oklab, var(--stop) 40%, transparent);
  }
  .alert[hidden] { display: none; }
  .alert.is-warn {
    background: color-mix(in oklab, var(--warn) 12%, var(--paper)); color: var(--warn-ink);
    border-color: color-mix(in oklab, var(--warn) 40%, transparent);
  }
  .alert-icon {
    flex-shrink: 0; width: 19px; height: 19px; margin-top: 1px; border-radius: 50%;
    display: flex; align-items: center; justify-content: center;
    background: var(--stop-ink); color: var(--paper); font-size: 12px; font-weight: 800;
  }
  .alert.is-warn .alert-icon { background: var(--warn-ink); }
  .alert strong { display: block; }
  .alert-text { color: inherit; opacity: .85; }
  .tabs { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
  .tab {
    font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
    background: transparent; color: var(--ink-2); border: 1px solid var(--line);
    border-radius: 999px; padding: 5px 12px;
  }
  .tab[aria-selected="true"] { background: var(--brand); color: #fff; border-color: transparent; }
  .snippet { position: relative; }
  .snippet pre {
    margin: 0; overflow-x: auto; background: var(--paper-2); border: 1px solid var(--line);
    border-radius: var(--radius); padding: 15px 92px 15px 15px;
    font-family: var(--mono); font-size: 12.5px; line-height: 1.6; color: var(--ink);
  }
  .snippet .copy-btn { position: absolute; top: 11px; right: 11px; }
  .facts { display: grid; grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); gap: 10px; margin: 0; }
  .fact {
    background: var(--paper-2); border: 1px solid var(--line); border-radius: 10px; padding: 10px 13px;
  }
  .fact dt { font-size: 11px; text-transform: uppercase; letter-spacing: .06em; color: var(--ink-3); }
  .fact dd { margin: 3px 0 0; font-family: var(--mono); font-size: 12.5px; word-break: break-word; }
  .theme-btn { padding: 5px 9px; line-height: 0; }
  .theme-btn svg { width: 15px; height: 15px; }
  :root[data-theme="dark"] .theme-sun, .theme-moon { display: none; }
  :root[data-theme="dark"] .theme-moon { display: block; }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) .theme-sun { display: none; }
    :root:not([data-theme="light"]) .theme-moon { display: block; }
    :root[data-theme="light"] .theme-sun { display: block; }
  }
  .foot {
    margin-top: 40px; padding-top: 20px; border-top: 1px solid var(--line);
    display: flex; flex-wrap: wrap; gap: 14px; justify-content: space-between; align-items: center;
    color: var(--ink-3); font-size: 12.5px;
  }
  .foot .db { display: inline-flex; align-items: center; gap: 8px; }
  .foot .db .dot { width: 7px; height: 7px; animation: none; background: var(--ink-3); }
  .foot .db.ok .dot { background: var(--ok); }
  .foot .db.warn .dot { background: var(--warn); }
  .foot .db.bad .dot { background: var(--stop); }
  .skip {
    position: absolute; left: -9999px; top: 8px; z-index: 10;
    background: var(--brand); color: #fff; padding: 8px 14px; border-radius: 8px;
    font-size: 13px; font-weight: 600; text-decoration: none;
  }
  .skip:focus { left: 8px; }
  .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
  .mono { font-family: var(--mono); }
  @media (prefers-reduced-motion: reduce) {
    .dot { animation: none; }
    .card { transition: none; }
    .card:hover { transform: none; }
  }
</style>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <main class="wrap" id="main">
    <div class="top-row">
      <span class="status" id="status"><span class="dot"></span><span id="status-text">Operational</span></span>
      <span class="badges">
        <span class="env-badge ${tone}">${esc(model.environment)}</span>
        <a class="copy-btn" href="/?format=json" title="Machine-readable service index">JSON</a>
        <button class="copy-btn theme-btn" type="button" id="theme" aria-label="Switch colour theme">
          <svg class="theme-sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.6v2.2M12 19.2v2.2M21.4 12h-2.2M4.8 12H2.6M18.6 5.4l-1.6 1.6M7 17l-1.6 1.6M18.6 18.6L17 17M7 7 5.4 5.4"/></svg>
          <svg class="theme-moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 14.6A8.6 8.6 0 0 1 9.4 3.5a8.6 8.6 0 1 0 11.1 11.1z"/></svg>
        </button>
      </span>
    </div>

    <div class="brand-row">
      <span class="brand-mark" aria-hidden="true">
        <svg width="18" height="18" viewBox="0 0 32 32" fill="none"><path fill="currentColor" d="M16 2c1 6-3 8-3 12a3 3 0 0 0 6 0c0-1.2-.4-2-1-2.8 3 1 5 4.4 5 7.8a7 7 0 1 1-14 0c0-5 4-8 4-12 0-2-1-3.5-1-5 1.6.6 3 2 4 5z"/></svg>
      </span>
      <h1>${esc(model.service)}</h1>
    </div>
    <p class="tagline">NAFRI platform &middot; REST API</p>
    <p class="sub">
      Base path <span class="mono">${esc(model.apiBase)}</span>
      <button class="copy-btn" type="button" data-copy="${esc(model.apiBase)}">Copy</button>
    </p>

    <div class="meta">
      <div class="chip"><span class="k">Version</span><span class="v">${esc(model.version)}</span></div>
      <div class="chip"><span class="k">Node</span><span class="v">${esc(model.node)}</span></div>
      <div class="chip"><span class="k">Platform</span><span class="v">${esc(model.platform)}/${esc(model.arch)}</span></div>
      <div class="chip"><span class="k">PID</span><span class="v">${model.pid}</span></div>
      <div class="chip"><span class="k">Memory (RSS)</span><span class="v">${model.memoryMb} MB</span></div>
      <div class="chip"><span class="k">Uptime</span><span class="v" id="uptime">&mdash;</span></div>
    </div>

    <div class="alert" id="alert" role="alert" hidden>
      <span class="alert-icon" aria-hidden="true">!</span>
      <div>
        <strong id="alert-title">Degraded</strong>
        <span class="alert-text" id="alert-text"></span>
      </div>
    </div>

    <div class="toc-sentinel" aria-hidden="true"></div>
    <nav class="toc" id="toc" aria-label="Page sections">
      ${toc.map((t) => `<a href="#${esc(t.id)}">${esc(t.label)}</a>`).join('')}
    </nav>

    <section class="section" id="quick-start">
      <h2>Quick start</h2>
      <p class="section-note">Every resource below needs a bearer token except the public ones. Tokens are short-lived; refresh at <span class="mono">${esc(model.apiBase)}/auth/refresh</span>.</p>
      <div class="tabs" role="tablist" aria-label="Quick start examples">
        <button class="tab" type="button" role="tab" id="tab-probe" aria-controls="snip-probe" aria-selected="true">Probe</button>
        <button class="tab" type="button" role="tab" id="tab-index" aria-controls="snip-index" aria-selected="false">Service index</button>
        <button class="tab" type="button" role="tab" id="tab-login" aria-controls="snip-login" aria-selected="false">Authenticate</button>
        <button class="tab" type="button" role="tab" id="tab-call" aria-controls="snip-call" aria-selected="false">Call the API</button>
      </div>
      <div class="snippet">
        <pre id="snip-probe" role="tabpanel" aria-labelledby="tab-probe" tabindex="0">${esc(snippetProbe)}</pre>
        <pre id="snip-index" role="tabpanel" aria-labelledby="tab-index" tabindex="0" hidden>${esc(snippetIndex)}</pre>
        <pre id="snip-login" role="tabpanel" aria-labelledby="tab-login" tabindex="0" hidden>${esc(snippetLogin)}</pre>
        <pre id="snip-call" role="tabpanel" aria-labelledby="tab-call" tabindex="0" hidden>${esc(snippetCall)}</pre>
        <button class="copy-btn" type="button" id="snip-copy" data-copy="${esc(snippetProbe)}" aria-label="Copy example">Copy</button>
      </div>
    </section>

    <section class="section" id="resources">
      <h2>API resources</h2>
      <p class="section-note">${model.resources.length} routers mounted under <span class="mono">${esc(model.apiBase)}</span>, grouped by what they are for.</p>
      <div class="controls">
        <div class="chips" role="group" aria-label="Filter by authentication">
          <button class="chip-btn" type="button" data-auth="all" aria-pressed="true">All</button>
          <button class="chip-btn" type="button" data-auth="public" aria-pressed="false">Public</button>
          <button class="chip-btn" type="button" data-auth="token" aria-pressed="false">Token</button>
        </div>
        <div class="filter">
          <input type="search" id="q" placeholder="Filter resources" aria-label="Filter API resources" aria-controls="res-list" autocomplete="off" />
          <kbd>/</kbd>
        </div>
      </div>
      <div class="res-list" id="res-list">${renderResources(model.resources, model.categories)}</div>
      <p class="res-empty" hidden>No resource matches that filter.</p>
    </section>

    <section class="section" id="endpoints">
      <h2>Service endpoints</h2>
      <p class="section-note">Open and unauthenticated, outside the versioned API.</p>
      <div class="grid">${renderCards(model.links.filter((l) => l.rel !== 'api'))}</div>
    </section>

    ${
      model.apps.length > 0
        ? `<section class="section" id="applications">
      <h2>Applications</h2>
      <p class="section-note">Sibling frontends on their well-known local ports. Each opens in a new tab.</p>
      <div class="grid">${renderCards(model.apps)}</div>
    </section>`
        : ''
    }

    ${renderFacts(model.runtime)}

    <footer class="foot">
      <span class="db" id="db"><span class="dot"></span><span id="db-text">Checking readiness&hellip;</span></span>
      <span class="rid" title="X-Request-Id of this page load">req <span class="mono">${esc(model.requestId)}</span></span>
      <span>Started <span class="mono">${esc(model.startedAt)}</span></span>
    </footer>
  </main>

  <div class="sr-only" id="live" role="status" aria-live="polite"></div>

  <script>
  (function () {
    var live = document.getElementById('live');

    // ── Theme toggle ──────────────────────────────────────────────────────
    // Resolves the *current* appearance first so the first click always flips what the
    // visitor is actually looking at, even with no stored preference.
    var root = document.documentElement;
    document.getElementById('theme').addEventListener('click', function () {
      var pinned = root.getAttribute('data-theme');
      var current = pinned || (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
      var next = current === 'dark' ? 'light' : 'dark';
      root.setAttribute('data-theme', next);
      try { localStorage.setItem('nafri.root.theme', next); } catch (e) {}
    });

    // ── Section nav + scrollspy ───────────────────────────────────────────
    var toc = document.getElementById('toc');
    var tocLinks = [].slice.call(toc.querySelectorAll('a'));
    if (window.IntersectionObserver) {
      // A one-pixel sentinel above the bar: cheaper and steadier than a scroll listener.
      var sentinel = document.querySelector('.toc-sentinel');
      if (sentinel) {
        new IntersectionObserver(function (entries) {
          toc.classList.toggle('is-stuck', !entries[0].isIntersecting);
        }).observe(sentinel);
      }
      var visible = {};
      var spy = new IntersectionObserver(
        function (entries) {
          entries.forEach(function (e) { visible[e.target.id] = e.isIntersecting; });
          // First section still in the band wins, so the highlight follows reading
          // order rather than whichever section happens to be tallest.
          var active = '';
          tocLinks.forEach(function (a) {
            var id = a.getAttribute('href').slice(1);
            if (!active && visible[id]) active = id;
          });
          tocLinks.forEach(function (a) {
            if (a.getAttribute('href') === '#' + active) a.setAttribute('aria-current', 'true');
            else a.removeAttribute('aria-current');
          });
        },
        { rootMargin: '-74px 0px -55% 0px', threshold: 0 },
      );
      tocLinks.forEach(function (a) {
        var el = document.getElementById(a.getAttribute('href').slice(1));
        if (el) spy.observe(el);
      });
    }

    // ── Quick-start tabs ──────────────────────────────────────────────────
    var tabs = [].slice.call(document.querySelectorAll('.tab'));
    var snipCopy = document.getElementById('snip-copy');
    function select(tab) {
      tabs.forEach(function (t) {
        var on = t === tab;
        t.setAttribute('aria-selected', on ? 'true' : 'false');
        var panel = document.getElementById(t.getAttribute('aria-controls'));
        panel.hidden = !on;
        if (on) snipCopy.setAttribute('data-copy', panel.textContent);
      });
    }
    tabs.forEach(function (tab, i) {
      tab.addEventListener('click', function () { select(tab); });
      tab.addEventListener('keydown', function (ev) {
        var d = ev.key === 'ArrowRight' ? 1 : ev.key === 'ArrowLeft' ? -1 : 0;
        if (!d) return;
        ev.preventDefault();
        var next = tabs[(i + d + tabs.length) % tabs.length];
        next.focus();
        select(next);
      });
    });

    // ── Resource filter ───────────────────────────────────────────────────
    // Two axes ANDed together: the free-text term and the auth chip. Groups whose
    // rows all fall out hide with them, so a narrow filter doesn't leave a column
    // of empty headings behind.
    var q = document.getElementById('q');
    var groups = [].slice.call(document.querySelectorAll('.res-group'));
    var rows = [].slice.call(document.querySelectorAll('.res'));
    var empty = document.querySelector('.res-empty');
    var chipBtns = [].slice.call(document.querySelectorAll('.chip-btn'));
    var authMode = 'all';

    function filter() {
      var term = q.value.trim().toLowerCase();
      var shown = 0;
      groups.forEach(function (g) {
        var local = 0;
        [].slice.call(g.querySelectorAll('.res')).forEach(function (row) {
          var hit =
            (!term || row.getAttribute('data-search').indexOf(term) !== -1) &&
            (authMode === 'all' || row.getAttribute('data-auth') === authMode);
          row.hidden = !hit;
          if (hit) local++;
        });
        g.hidden = local === 0;
        var n = g.querySelector('.res-group-count .n');
        if (n) n.textContent = String(local);
        shown += local;
      });
      empty.hidden = shown !== 0;
      live.textContent = shown + ' of ' + rows.length + ' resources shown';
    }

    chipBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        authMode = btn.getAttribute('data-auth');
        chipBtns.forEach(function (b) {
          b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
        });
        filter();
      });
    });
    q.addEventListener('input', filter);
    q.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { q.value = ''; filter(); }
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== '/' || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      var tag = (document.activeElement && document.activeElement.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      ev.preventDefault();
      q.focus();
      q.select();
    });

    // ── Live uptime ───────────────────────────────────────────────────────
    // Anchored to a wall-clock baseline rather than incremented per tick, so a
    // throttled background tab resumes with the correct value instead of drifting.
    var el = document.getElementById('uptime');
    var base = ${model.uptimeSeconds};
    var t0 = Date.now();
    function fmt(s) {
      var d = Math.floor(s / 86400); s -= d * 86400;
      var h = Math.floor(s / 3600); s -= h * 3600;
      var m = Math.floor(s / 60); var sec = s - m * 60;
      var out = [];
      if (d) out.push(d + 'd');
      if (d || h) out.push(h + 'h');
      if (d || h || m) out.push(m + 'm');
      out.push(sec + 's');
      return out.join(' ');
    }
    function tick() { el.textContent = fmt(base + Math.floor((Date.now() - t0) / 1000)); }
    tick();
    setInterval(tick, 1000);

    // ── Live readiness ────────────────────────────────────────────────────
    // Polls only while the tab is visible, aborts a hung request, and backs off
    // after failures so a downed database doesn't turn into a request storm.
    var db = document.getElementById('db');
    var dbText = document.getElementById('db-text');
    var alertBox = document.getElementById('alert');
    var alertTitle = document.getElementById('alert-title');
    var alertText = document.getElementById('alert-text');
    var statusChip = document.getElementById('status');
    var statusText = document.getElementById('status-text');
    var OK_DELAY = 20000, MAX_DELAY = 120000;
    var delay = OK_DELAY, timer = null, inflight = false;

    function schedule(ms) {
      clearTimeout(timer);
      if (document.hidden) return;
      timer = setTimeout(ready, ms);
    }
    // One place decides how a readiness result looks, so the footer dot, the header
    // chip and the banner can never disagree about whether the service is healthy.
    function paint(state, text) {
      var down = state === 'warn' || state === 'bad';
      db.className = 'db ' + state;
      dbText.textContent = text;
      statusChip.className = down ? 'status is-down' : 'status';
      statusText.textContent = down ? 'Degraded' : 'Operational';
      alertBox.className = state === 'warn' ? 'alert is-warn' : 'alert';
      alertBox.hidden = !down;
      if (down) {
        alertTitle.textContent =
          state === 'warn' ? 'Dependency unavailable' : 'Readiness check unreachable';
        alertText.textContent = text + ' — anything that touches the database will fail.';
      }
    }
    function ready() {
      if (inflight || document.hidden) return;
      inflight = true;
      var ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      var bail = setTimeout(function () { if (ctl) ctl.abort(); }, 5000);
      var started = Date.now();
      fetch('/readyz', {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: ctl ? ctl.signal : undefined,
      })
        .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
        .then(function (res) {
          var ms = Date.now() - started;
          var state = res.j && res.j.checks && res.j.checks.database;
          if (res.ok && state === 'up') {
            paint('ok', 'Database connected · ' + ms + 'ms');
            delay = OK_DELAY;
          } else {
            paint('warn', 'Database ' + (state || 'unavailable'));
            delay = Math.min(delay * 2, MAX_DELAY);
          }
        })
        .catch(function () {
          paint('bad', 'Readiness check unreachable');
          delay = Math.min(delay * 2, MAX_DELAY);
        })
        .then(function () {
          clearTimeout(bail);
          inflight = false;
          schedule(delay);
        });
    }
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) clearTimeout(timer);
      else ready();
    });
    ready();

    // ── Copy to clipboard ─────────────────────────────────────────────────
    var DONE_ICON = ${JSON.stringify(ICON_DONE)};
    function copy(text) {
      if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
      // http:// deployments (LAN-IP dev) have no async clipboard — fall back to a
      // hidden textarea so the button still works instead of reporting failure.
      return new Promise(function (resolve, reject) {
        var ta = document.createElement('textarea');
        ta.value = text;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-1000px;opacity:0';
        document.body.appendChild(ta);
        ta.select();
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        document.body.removeChild(ta);
        ok ? resolve() : reject();
      });
    }
    document.addEventListener('click', function (ev) {
      var btn = ev.target.closest ? ev.target.closest('[data-copy]') : null;
      if (!btn) return;
      // innerHTML, not textContent: the per-row buttons are icons, and writing text
      // into them would delete the SVG for good.
      var icon = btn.classList.contains('icon-btn');
      var reset = btn.innerHTML;
      copy(btn.getAttribute('data-copy') || '').then(
        function () {
          if (icon) { btn.innerHTML = DONE_ICON; btn.classList.add('is-done'); }
          else btn.textContent = 'Copied';
          live.textContent = 'Copied to clipboard';
        },
        function () {
          if (!icon) btn.textContent = 'Failed';
          live.textContent = 'Copy failed';
        },
      );
      setTimeout(function () {
        btn.innerHTML = reset;
        btn.classList.remove('is-done');
      }, 1400);
    });
  })();
  </script>
</body>
</html>`;
}
