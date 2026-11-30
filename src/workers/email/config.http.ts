import type http from 'node:http';
import { logger } from '@/config/logger';
import {
  emailConfigFingerprint,
  getWorkerMailProvider,
  resetEmailConfigCache,
  resolveEmailConfig,
  type ResolvedEmailConfig,
  type ResolvedField,
} from './mail-provider';

/**
 * The config surface the platform console reads through nafri-backend.
 *
 * Same `/internal/*` posture as `preview.http.ts`: ClusterIP, no Ingress, unauthenticated.
 * Nothing here returns a credential — `smtp_password` reports a mask and its SOURCE, never
 * its value — and nothing here sends. The gate that matters lives on nafri-backend's
 * `/platform/notify/*` routes, where there is a staff identity to check.
 *
 * The response shape is a CONTRACT with `notify-config.service.ts`'s `EffectiveEmailConfig`.
 * Both now live in this repo, so a change to one is a compile error in the other rather than
 * a screen that silently renders nulls.
 */

function json(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

function field<T>(resolved: ResolvedField<T>): { value: T | null; source: string } {
  return { value: resolved.value ?? null, source: resolved.source };
}

export function describeEmailConfig(config: ResolvedEmailConfig) {
  return {
    revision: config.revision,
    provider: { value: config.provider.value, source: config.provider.source },
    // The `console` driver logs and delivers nothing; a settings screen that does not say so
    // out loud is how a green "saved" tick sits above an inbox that stays empty.
    delivers: config.provider.value !== 'console',
    fingerprint: emailConfigFingerprint(config),
    fields: {
      smtp_host: field(config.host),
      smtp_port: field(config.port),
      smtp_secure: field(config.secure),
      smtp_user: field(config.user),
      smtp_password: {
        value: config.password.value ? '••••••••' : null,
        source: config.password.value ? config.password.source : 'default',
      },
      mail_default_from: field(config.defaultFrom),
      mail_reply_to: field(config.replyTo),
      email_brand_name: field(config.brandName),
    },
  };
}

/**
 * Open an SMTP connection and authenticate, without sending anything.
 *
 * `verify()` is EHLO + STARTTLS + AUTH — the same handshake the circuit-breaker probe uses.
 * It is the only check that separates "the host is wrong" from "the app password is wrong"
 * without putting a message in somebody's inbox, which is exactly the question a staffer has
 * after typing six fields.
 */
async function verifySmtp(): Promise<{ ok: boolean; latency_ms: number; error: string | null }> {
  const startedAt = Date.now();
  const provider = await getWorkerMailProvider();

  if (provider.driver !== 'smtp') {
    return {
      ok: false,
      latency_ms: 0,
      error:
        `The configured provider is "${provider.driver}", which has no server to ` +
        'connect to. Set the provider to SMTP to test a connection.',
    };
  }

  const verifiable = provider as unknown as {
    transporter?: { verify?: () => Promise<unknown> };
  };
  const verify = verifiable.transporter?.verify;
  if (typeof verify !== 'function') {
    return { ok: false, latency_ms: 0, error: 'This provider exposes no verify().' };
  }

  try {
    await verify.call(verifiable.transporter);
    return { ok: true, latency_ms: Date.now() - startedAt, error: null };
  } catch (error) {
    // Reported, not thrown: "your credentials are wrong" is the ANSWER to this request, not a
    // failure of it, and a 500 would render as "could not reach the worker".
    return {
      ok: false,
      latency_ms: Date.now() - startedAt,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * Handle `/internal/config*` and `/internal/smtp/*`, or report that this was not one of ours
 * so the caller's 404 stays the single place a miss is answered.
 */
export async function handleConfigRoute(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (pathname === '/internal/config') {
    if (req.method !== 'GET') {
      json(res, 405, { error: 'method_not_allowed', allow: 'GET' });
      return true;
    }
    json(res, 200, describeEmailConfig(await resolveEmailConfig()));
    return true;
  }

  if (pathname === '/internal/config/reload') {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'method_not_allowed', allow: 'POST' });
      return true;
    }
    // Only drops the cache. The next resolve re-reads Postgres and the provider factory
    // rebuilds the transport if — and only if — the fingerprint actually moved. Without this
    // ping a saved setting would wait out CONFIG_CACHE_TTL_MS before taking effect, and the
    // operator would be told it saved while the old transport was still in use.
    resetEmailConfigCache();
    const config = await resolveEmailConfig();
    logger.info({ revision: config.revision }, 'config: reloaded on request');
    json(res, 200, describeEmailConfig(config));
    return true;
  }

  if (pathname === '/internal/smtp/verify') {
    if (req.method !== 'POST') {
      json(res, 405, { error: 'method_not_allowed', allow: 'POST' });
      return true;
    }
    json(res, 200, await verifySmtp());
    return true;
  }

  return false;
}
