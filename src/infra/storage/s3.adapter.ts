import { createReadStream } from 'node:fs';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { env } from '@/config/env';
import { getClockOffsetMs, getCorrectedNow } from '@/infra/clock/clock-skew';
import {
  buildStorageKey,
  type StorageAdapter,
  type StorageSaveInput,
  type StoredObject,
} from '@/infra/storage/storage.interface';

/**
 * S3 / S3-compatible backend (Cloudflare R2, Wasabi, MinIO…). `forcePathStyle`
 * keeps it working against non-AWS endpoints. Reads are returned as presigned GET
 * URLs (private bucket). For very large multipart uploads, swap PutObjectCommand
 * for @aws-sdk/lib-storage's `Upload`.
 *
 * R2 note: the SDK's default flexible checksums (`WHEN_SUPPORTED`) add a CRC32
 * trailer / `x-amz-sdk-checksum-algorithm` header that several S3-compatible
 * stores (R2, MinIO, Backblaze) reject or mis-sign. Pinning both to
 * `WHEN_REQUIRED` keeps requests plain SigV4 and portable across providers; set
 * S3_REGION=auto for R2.
 */
export class S3StorageAdapter implements StorageAdapter {
  readonly driver = 's3' as const;
  private readonly bucket = env.S3_BUCKET!;
  private readonly client = new S3Client({
    region: env.S3_REGION,
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    // Covers the REAL requests below (save/delete): a badly-skewed node otherwise gets
    // RequestTimeTooSkewed on every PUT. Read as a getter so a later probe is picked up.
    get systemClockOffset(): number {
      return getClockOffsetMs();
    },
    ...(env.S3_ENDPOINT_URL ? { endpoint: env.S3_ENDPOINT_URL, forcePathStyle: true } : {}),
    ...(env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY
      ? {
          credentials: {
            accessKeyId: env.AWS_ACCESS_KEY_ID,
            secretAccessKey: env.AWS_SECRET_ACCESS_KEY,
          },
        }
      : {}),
  });

  async save(input: StorageSaveInput): Promise<StoredObject> {
    const key = input.key ?? buildStorageKey(input.originalName, input.keyPrefix);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: createReadStream(input.tmpPath),
        ContentType: input.contentType,
        ContentLength: input.size,
      }),
    );
    return {
      bucket: this.bucket,
      key,
      url: await this.getUrl(key),
      filename: input.originalName,
      contentType: input.contentType,
      size: input.size,
    };
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  /**
   * `signingDate` is NOT optional decoration — it is the fix for a production outage.
   *
   * The URL is valid only inside `[X-Amz-Date, X-Amz-Date + expiresIn]`, and `X-Amz-Date` is
   * stamped from whatever clock the signing process happens to have. One replica ~7h fast served
   * a 403 for every image while its sibling served fine, so images loaded on one refresh and
   * broke on the next.
   *
   * `systemClockOffset` above does NOT rescue this: it is applied by the request-signing
   * middleware for real API calls only. `SignatureV4.presign()` defaults `signingDate` to a bare
   * `new Date()`, so pre-signing reads the raw system clock and silently ignores the offset.
   * Passing it explicitly is the only thing that works — deleting this line reintroduces the bug
   * in a form that looks correct and fails only on a drifted node.
   */
  getUrl(key: string): Promise<string> {
    return getSignedUrl(this.client, new GetObjectCommand({ Bucket: this.bucket, Key: key }), {
      expiresIn: env.S3_SIGNED_URL_EXPIRE,
      signingDate: getCorrectedNow(),
    });
  }

  /**
   * A missing key is a 404/`NotFound`, which the SDK raises rather than returns — so only that
   * one shape means "absent". Anything else (403 from a bad key pair, a network fault) is
   * rethrown: answering `false` there would tell the seed to re-upload every object on a
   * transient error.
   */
  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return true;
    } catch (err) {
      const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
      if (e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404) {
        return false;
      }
      throw err;
    }
  }
}
