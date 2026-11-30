/**
 * Ambient types for `heic-convert` (v2), which ships none. It is a CommonJS module whose
 * default export decodes a HEIC/HEIF buffer into a JPEG/PNG buffer — we use it to cover the
 * one thing sharp's bundled libvips can't do reliably: assemble Apple's tiled HEIC grids.
 */
declare module 'heic-convert' {
  interface HeicConvertOptions {
    buffer: Buffer | Uint8Array | ArrayBuffer;
    format: 'JPEG' | 'PNG';
    /** 0–1, JPEG only. */
    quality?: number;
  }
  function convert(options: HeicConvertOptions): Promise<Buffer>;
  export = convert;
}
