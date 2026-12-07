import { test } from 'node:test';
import assert from 'node:assert/strict';
import { originalType, webpDimensions } from '../src/images.ts';

// Minimal frame header fixture; these tests exercise parsing, not pixel decoding.
export function webp(width, height, extraChunk = '') {
  const chunk = Buffer.alloc(18);
  chunk.write('VP8 '); chunk.writeUInt32LE(10, 4);
  chunk.set([0x9d, 1, 0x2a], 11); chunk.writeUInt16LE(width, 14); chunk.writeUInt16LE(height, 16);
  const extra = extraChunk ? Buffer.concat([Buffer.from(extraChunk), Buffer.alloc(4)]) : Buffer.alloc(0);
  const header = Buffer.alloc(12); header.write('RIFF'); header.writeUInt32LE(4 + chunk.length + extra.length, 4); header.write('WEBP', 8);
  return Buffer.concat([header, chunk, extra]);
}
test('extracts WebP dimensions and rejects metadata, animation and truncation', () => {
  assert.deepEqual(webpDimensions(webp(480, 320)), { width: 480, height: 320 });
  for (const kind of ['EXIF', 'XMP ', 'ANIM']) assert.throws(() => webpDimensions(webp(480, 320, kind)));
  assert.throws(() => webpDimensions(webp(480, 320).subarray(0, 25)));
  assert.throws(() => webpDimensions(Buffer.from('not an image')));
});
test('original signatures reject disguised content', () => {
  assert.equal(originalType(Buffer.from([255, 216, 255, 0])), 'image/jpeg');
  assert.equal(originalType(Buffer.from('<script>bad</script>')), null);
});
