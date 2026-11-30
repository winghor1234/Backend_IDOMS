import { shouldConvertToWebp } from './image-processing';

describe('shouldConvertToWebp', () => {
  it.each([
    ['image/avif', 'photo.avif'],
    ['image/jpeg', 'photo.jpg'],
    ['image/png', 'photo.png'],
    ['image/webp', 'photo.webp'],
    ['image/tiff', 'photo.tif'],
    ['image/heic', 'photo.heic'],
    ['image/heif', 'photo.heif'],
  ])('returns true for convertible raster %s', (mimetype, name) => {
    expect(shouldConvertToWebp(mimetype, name)).toBe(true);
  });

  it.each([
    ['image/gif', 'anim.gif'],
    ['application/pdf', 'doc.pdf'],
    ['image/svg+xml', 'icon.svg'],
  ])('returns false for pass-through type %s', (mimetype, name) => {
    expect(shouldConvertToWebp(mimetype, name)).toBe(false);
  });

  it('falls back to the extension when the browser sends a generic MIME', () => {
    expect(shouldConvertToWebp('application/octet-stream', 'photo.heic')).toBe(true);
    expect(shouldConvertToWebp('', 'photo.tif')).toBe(true);
    expect(shouldConvertToWebp('application/zip', 'photo.avif')).toBe(true);
  });

  it('rejects a generic MIME with an unknown or missing extension', () => {
    expect(shouldConvertToWebp('application/octet-stream', 'archive.zip')).toBe(false);
    expect(shouldConvertToWebp('', 'noextension')).toBe(false);
  });
});
