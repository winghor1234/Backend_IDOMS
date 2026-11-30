import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

/**
 * Pins the SDK contract that `S3StorageAdapter.getUrl` depends on.
 *
 * A pre-signed URL is only valid inside `[X-Amz-Date, X-Amz-Date + X-Amz-Expires]`, and
 * `X-Amz-Date` comes from the signing process's clock. In production one replica ran ~7h fast and
 * every image it signed came back 403 from R2, while the sibling replica signed working URLs —
 * so images loaded on one refresh and broke on the next.
 *
 * These tests exist because the OBVIOUS fix does not work, and fails silently: see the second
 * block. If an SDK upgrade ever changes either behaviour, this file is what catches it.
 */

const ENDPOINT = 'https://acct123.r2.cloudflarestorage.com';
const BUCKET = 'nafri';

function makeClient(extra: Record<string, unknown> = {}): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: ENDPOINT,
    forcePathStyle: true,
    credentials: { accessKeyId: 'test-key', secretAccessKey: 'test-secret' },
    ...extra,
  });
}

const presign = (client: S3Client, options: Record<string, unknown>): Promise<string> =>
  getSignedUrl(client, new GetObjectCommand({ Bucket: BUCKET, Key: 'org/1/menus/photo.webp' }), {
    expiresIn: 3600,
    ...options,
  });

const amzDate = (url: string): string => new URL(url).searchParams.get('X-Amz-Date') ?? '';

/** `20260102T030405Z` -> epoch ms. */
function parseAmzDate(stamp: string): number {
  const iso = stamp.replace(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/, '$1-$2-$3T$4:$5:$6Z');
  return Date.parse(iso);
}

describe('pre-signed URLs honour an explicit signingDate', () => {
  it('stamps X-Amz-Date from signingDate, not from the system clock', async () => {
    const signingDate = new Date('2026-01-02T03:04:05Z');
    const url = await presign(makeClient(), { signingDate });

    expect(amzDate(url)).toBe('20260102T030405Z');
  });

  // The real correction: a node 7h fast must still mint a URL stamped at true time.
  it('a corrected date cancels a fast local clock', async () => {
    const skewMs = 7 * 60 * 60 * 1000;
    const corrected = new Date(Date.now() - skewMs);
    const url = await presign(makeClient(), { signingDate: corrected });

    expect(Math.abs(parseAmzDate(amzDate(url)) - corrected.getTime())).toBeLessThan(1000);
  });
});

describe('systemClockOffset does NOT reach the presigner', () => {
  /**
   * The trap. `systemClockOffset` is applied by the request-signing middleware for real API
   * calls; `SignatureV4.presign()` defaults `signingDate` to a bare `new Date()` and never
   * consults it. Setting it and calling this fixed would leave the bug in place, looking fixed.
   */
  it('ignores a 7h offset when no signingDate is passed', async () => {
    const url = await presign(makeClient({ systemClockOffset: 7 * 60 * 60 * 1000 }), {});

    // Stamped from the raw clock — the offset was silently dropped.
    expect(Math.abs(parseAmzDate(amzDate(url)) - Date.now())).toBeLessThan(60_000);
  });

  it('an explicit signingDate still wins over systemClockOffset', async () => {
    const signingDate = new Date('2026-01-02T03:04:05Z');
    const url = await presign(makeClient({ systemClockOffset: 7 * 60 * 60 * 1000 }), {
      signingDate,
    });

    expect(amzDate(url)).toBe('20260102T030405Z');
  });
});
