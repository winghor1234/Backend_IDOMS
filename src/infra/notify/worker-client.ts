import { env } from '@/config/env';
import { ServiceUnavailableError } from '@/common/errors';

/**
 * One HTTP call to a notify worker's `/internal/*` surface.
 *
 * ─────────────────────────────────────────────────────────────────────────────────────
 * WHY THIS EXISTS AS ITS OWN FILE
 *
 *   `email-tests.service.ts` grew a private `callWorker` when template preview moved to
 *   hankha-email-send. There are now two workers to reach and four screens reaching them —
 *   config read/reload, SMTP verify, WhatsApp session/QR/groups — and a second private copy
 *   would drift on the one thing that matters here: the error text. A staffer who sees
 *   "preview is broken" cannot act; one who sees "hankha-whatsapp-send did not answer at
 *   http://…:8082 — check WHATSAPP_SEND_BASE_URL" can.
 *
 *   `/internal/*` is ClusterIP and unauthenticated by design, matching `/metrics` beside it.
 *   Nothing there sends, writes, or returns a credential — EXCEPT the WhatsApp QR, which is
 *   why the route in front of it is gated to owner/operator on THIS server rather than left
 *   open on the worker.
 * ─────────────────────────────────────────────────────────────────────────────────────
 */

/** Long enough for a cold worker, short enough that a staff screen fails visibly. */
const WORKER_TIMEOUT_MS = 5_000;

/**
 * Booting a Chromium session and asking WhatsApp Web for every group are both far slower
 * than a template render, and a 5s cap turns "it worked, slowly" into a false outage.
 */
const SLOW_WORKER_TIMEOUT_MS = 20_000;

export type NotifyWorker = 'email' | 'whatsapp';

interface WorkerDescriptor {
  service: string;
  baseUrl: string;
  envVar: string;
}

function describe(worker: NotifyWorker): WorkerDescriptor {
  return worker === 'email'
    ? {
        service: 'nafri-email-worker',
        baseUrl: env.EMAIL_SEND_BASE_URL,
        envVar: 'EMAIL_SEND_BASE_URL',
      }
    : {
        service: 'hankha-whatsapp-send',
        baseUrl: env.WHATSAPP_SEND_BASE_URL,
        envVar: 'WHATSAPP_SEND_BASE_URL',
      };
}

export interface CallWorkerOptions extends RequestInit {
  /** Use the longer budget for session boot / group listing. */
  slow?: boolean;
}

/**
 * Call a worker, translating its failure into something a staffer can act on.
 *
 * A 503 rather than a 500 on purpose: a worker being down is an operational fact about a
 * dependency, not a bug in this request, and naming the env var is what turns "the screen
 * is broken" into a one-line fix.
 */
export async function callNotifyWorker<T>(
  worker: NotifyWorker,
  path: string,
  options: CallWorkerOptions = {},
): Promise<T> {
  const { slow, ...init } = options;
  const { service, baseUrl, envVar } = describe(worker);

  let response: Response;
  try {
    response = await fetch(`${baseUrl.replace(/\/+$/, '')}${path}`, {
      ...init,
      signal: AbortSignal.timeout(slow ? SLOW_WORKER_TIMEOUT_MS : WORKER_TIMEOUT_MS),
    });
  } catch (error) {
    throw new ServiceUnavailableError(
      `${service} did not answer at ${baseUrl} ` +
        `(${error instanceof Error ? error.message : String(error)}). ` +
        `Check ${envVar} and that the worker is up.`,
    );
  }

  if (!response.ok) {
    // The worker's own body carries the zod issue list on a 400, which is the whole
    // diagnostic value of the round trip; dropping it would leave a bare status code.
    const body = await response.text().catch(() => '');
    throw new ServiceUnavailableError(
      `${service} returned ${response.status} for ${path}${body ? `: ${body.slice(0, 500)}` : ''}`,
    );
  }

  return (await response.json()) as T;
}

/**
 * Best-effort ping — for the config reload that follows a save.
 *
 * Deliberately swallows everything and reports a string instead of throwing. A worker that
 * is down must not fail the WRITE: the row is committed, and every worker re-reads it within
 * its cache TTL anyway. Turning a slow apply into a failed save would be strictly worse.
 */
export async function notifyWorkerBestEffort(
  worker: NotifyWorker,
  path: string,
  options: CallWorkerOptions = {},
): Promise<string | null> {
  try {
    await callNotifyWorker(worker, path, { method: 'POST', ...options });
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}
