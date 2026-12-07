import { assert } from './types.ts';
// Parse the dimensions from WebP image headers and reject metadata chunks.
// Browser encoders must produce static derivatives without EXIF, XMP or animation.
export function webpDimensions(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at: number, count: number) => String.fromCharCode(...bytes.slice(at, at + count));
  assert(bytes.length >= 20 && ascii(0, 4) === 'RIFF' && ascii(8, 4) === 'WEBP' && view.getUint32(4, true) + 8 === bytes.length, 'Invalid WebP file');
  let dimensions: { width: number; height: number } | undefined;
  let imageCount = 0;
  let at = 12;
  for (; at + 8 <= bytes.length;) {
    const kind = ascii(at, 4); const size = view.getUint32(at + 4, true); const start = at + 8;
    assert(start + size <= bytes.length, 'Truncated WebP');
    assert(!['EXIF', 'XMP ', 'ANIM', 'ANMF'].includes(kind), 'Public images must be static and contain no EXIF or XMP metadata');
    if (kind === 'VP8 ') {
      imageCount++;
      assert(size >= 10 && bytes[start + 3] === 0x9d && bytes[start + 4] === 1 && bytes[start + 5] === 0x2a, 'Invalid WebP frame');
      dimensions = { width: view.getUint16(start + 6, true) & 0x3fff, height: view.getUint16(start + 8, true) & 0x3fff };
    } else if (kind === 'VP8L') {
      imageCount++;
      assert(size >= 5 && bytes[start] === 0x2f, 'Invalid lossless WebP');
      const bits = view.getUint32(start + 1, true);
      dimensions = { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    } else assert(['VP8X', 'ALPH', 'ICCP'].includes(kind), 'Unsupported WebP chunk');
    at = start + size + (size % 2);
  }
  assert(at === bytes.length && imageCount === 1 && dimensions && dimensions.width > 0 && dimensions.height > 0, 'Invalid WebP structure');
  return dimensions;
}
export function originalType(bytes: Uint8Array): string | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((b, i) => bytes[i] === b)) return 'image/png';
  if (String.fromCharCode(...bytes.slice(0, 4)) === 'RIFF' && String.fromCharCode(...bytes.slice(8, 12)) === 'WEBP') return 'image/webp';
  return null;
}
export function originalDimensions(bytes: Uint8Array): { width: number; height: number } {
  const type = originalType(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (type === 'image/png') {
    assert(bytes.length >= 24 && String.fromCharCode(...bytes.slice(12, 16)) === 'IHDR', 'Invalid PNG header');
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (type === 'image/webp') {
    assert(bytes.length >= 30, 'Invalid original WebP header');
    const kind = String.fromCharCode(...bytes.slice(12, 16));
    if (kind === 'VP8X') return { width: 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16), height: 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16) };
    if (kind === 'VP8 ') return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
    if (kind === 'VP8L' && bytes[20] === 0x2f) {
      const bits = view.getUint32(21, true); return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
    }
  }
  if (type === 'image/jpeg') {
    let at = 2;
    while (at + 4 <= bytes.length) {
      assert(bytes[at] === 0xff, 'Invalid JPEG marker');
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 1 || (marker >= 0xd0 && marker <= 0xd7)) continue;
      assert(at + 2 <= bytes.length, 'Truncated JPEG header');
      const size = view.getUint16(at);
      assert(size >= 2 && at + size <= bytes.length, 'JPEG header exceeds validation limit');
      if ([0xc0, 0xc1, 0xc2].includes(marker)) {
        assert(size >= 8, 'Invalid JPEG frame');
        return { width: view.getUint16(at + 5), height: view.getUint16(at + 3) };
      }
      at += size;
    }
  }
  throw new Error('Unsupported or invalid original image header');
}
