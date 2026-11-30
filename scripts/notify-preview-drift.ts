/**
 * Renders every previewable template, in every locale, BOTH ways — in-process through
 * `src/infra/mail/templates/`, and over the email worker's `/internal/render` — and reports
 * any difference.
 *
 * WHAT THIS PROVES NOW, AND WHAT IT USED TO
 *
 *   It was written when hankha-email-send was a separate repo carrying its own forked copy
 *   of these templates and locales. Two independent trees that never resynced, so a fix
 *   landed on one side stayed invisible on the other until a customer read the result. It
 *   earned itself immediately: the first run found `formatExpiry` hardcoded to `'lo'` in the
 *   worker, putting a Lao month name in the expiry line of every English, Thai, Chinese,
 *   Vietnamese, Japanese and Korean email. Both sides rendered a perfectly plausible
 *   message; nothing else would have caught it.
 *
 *   That entire failure class is now structurally impossible. The worker lives in this repo
 *   and renders from these exact files — there is no second tree left to drift.
 *
 *   So this is no longer a drift check. What it still catches is the transport: that the
 *   worker is reachable, that its preview surface answers, and that what comes back over
 *   HTTP is byte-identical to what the same code produces in-process. A difference now means
 *   a serialization or request-shape bug, not a template regression. Worth running after
 *   touching the preview endpoint or the worker's HTTP layer; no longer worth running after
 *   every template change.
 *
 *   npx tsx --env-file=.env scripts/notify-preview-drift.ts
 *
 * The worker must be reachable at EMAIL_SEND_BASE_URL. Point WEB_BASE_URL at the same origin
 * on both sides first — otherwise every link differs and the real signal is buried.
 */
import { env } from '@/config/env';
import { EmailTestsService } from '@/modules/platform-admin/email-tests.service';
import { MAIL_LOCALES } from '@/infra/mail/i18n';
import { EMAIL_TEST_TEMPLATE_IDS } from '@/modules/platform-admin/platform-admin.schema';

const mutable = env as unknown as { NOTIFY_QUEUE: boolean };
const service = new EmailTestsService();

/**
 * Two things legitimately differ between any two renders and must not be reported: the
 * throwaway token is minted per call by design, and the expiry is wall-clock to the minute,
 * so two renders either side of a tick would otherwise read as drift forever.
 */
/**
 * `custom` is excluded because there is nothing to compare: it exists only in the worker.
 * That was deliberate — the two mail trees are hand-copied and have drifted silently once,
 * so a template with no product callers was not worth a fifth fork of a directory that
 * gets deleted at cutover step 5. A template with ONE implementation cannot drift; this
 * check is for the ones with two.
 */
const COMPARABLE_TEMPLATE_IDS = EMAIL_TEST_TEMPLATE_IDS.filter((id) => id !== 'custom');

const normalize = (value: string) =>
  value.replace(/EMAILTEST-[0-9a-f]+/g, 'TOKEN').replace(/\d{1,2}:\d{2}/g, 'HH:MM');

async function main(): Promise<void> {
  console.log(`comparing this server against ${env.EMAIL_SEND_BASE_URL}\n`);

  let identical = 0;
  const drift: string[] = [];

  for (const templateId of COMPARABLE_TEMPLATE_IDS) {
    for (const locale of MAIL_LOCALES) {
      mutable.NOTIFY_QUEUE = false;
      const inline = await service.render(templateId, locale, {});
      mutable.NOTIFY_QUEUE = true;
      const worker = await service.render(templateId, locale, {});

      const parts = [
        ['subject', inline.subject === worker.subject],
        ['html', normalize(inline.html) === normalize(worker.html)],
        ['text', normalize(inline.text) === normalize(worker.text)],
      ] as const;

      const bad = parts.filter(([, ok]) => !ok).map(([name]) => name);
      if (bad.length === 0) {
        identical++;
      } else {
        drift.push(
          `${templateId}/${locale}: ${bad.join(', ')} differ` +
            (inline.subject === worker.subject
              ? ''
              : `\n      backend: ${inline.subject}\n      worker : ${worker.subject}`),
        );
      }
    }
  }

  const total = COMPARABLE_TEMPLATE_IDS.length * MAIL_LOCALES.length;
  console.log(`identical: ${identical} / ${total}`);

  if (drift.length > 0) {
    console.log(`\nDRIFT (${drift.length}):`);
    for (const line of drift) console.log(`  ${line}`);
    console.log(
      '\nThe worker is what sends once NOTIFY_QUEUE is on. Resolve before step 4 — and\n' +
        'check WEB_BASE_URL matches on both sides before reading a link difference as a bug.',
    );
    process.exit(1);
  }

  console.log('no drift — the worker renders byte-identical markup to this server.');
}

await main();
