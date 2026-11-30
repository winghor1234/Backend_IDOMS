import { isInternalAvatarKey, storageKeyFromPresignedUrl } from '@/infra/storage/avatar';

const ENDPOINT = 'https://acct123.r2.cloudflarestorage.com';
const BUCKET = 'nafri';
const SIGNED = `${ENDPOINT}/${BUCKET}/seed/org/1/logos/demo.avif?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef&X-Amz-Expires=3600`;

describe('isInternalAvatarKey', () => {
  it('accepts a bare storage key', () => {
    expect(isInternalAvatarKey('avatars/12/2026/07/uuid-photo.avif')).toBe(true);
  });

  it.each([null, undefined, '', 'https://cdn.example.com/logo.png', '/uploads/logo.png'])(
    'rejects %p',
    (value) => {
      expect(isInternalAvatarKey(value)).toBe(false);
    },
  );
});

describe('storageKeyFromPresignedUrl', () => {
  it('recovers the key from a presigned URL for our own bucket', () => {
    expect(storageKeyFromPresignedUrl(SIGNED, ENDPOINT, BUCKET)).toBe('seed/org/1/logos/demo.avif');
  });

  it('decodes percent-escapes in the key', () => {
    const url = `${ENDPOINT}/${BUCKET}/org/1/my%20logo.avif?X-Amz-Signature=abc`;
    expect(storageKeyFromPresignedUrl(url, ENDPOINT, BUCKET)).toBe('org/1/my logo.avif');
  });

  // The whole point of the narrow match: a URL a customer pasted in must survive untouched.
  it('leaves an unsigned URL on our host alone', () => {
    const url = `${ENDPOINT}/${BUCKET}/org/1/public.avif`;
    expect(storageKeyFromPresignedUrl(url, ENDPOINT, BUCKET)).toBeNull();
  });

  it('leaves another host alone even when signed', () => {
    const url = `https://evil.example.com/${BUCKET}/org/1/x.avif?X-Amz-Signature=abc`;
    expect(storageKeyFromPresignedUrl(url, ENDPOINT, BUCKET)).toBeNull();
  });

  it('leaves another bucket on our host alone', () => {
    const url = `${ENDPOINT}/other-bucket/org/1/x.avif?X-Amz-Signature=abc`;
    expect(storageKeyFromPresignedUrl(url, ENDPOINT, BUCKET)).toBeNull();
  });

  it('returns null when storage is not S3-configured', () => {
    expect(storageKeyFromPresignedUrl(SIGNED, undefined, undefined)).toBeNull();
  });

  it('returns null for a non-URL', () => {
    expect(storageKeyFromPresignedUrl('avatars/12/photo.avif', ENDPOINT, BUCKET)).toBeNull();
  });
});
