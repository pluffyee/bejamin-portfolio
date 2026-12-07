export class Bucket {
  objects = new Map();
  sequence = 0;
  failNextWrite = false;
  async put(key, value, options = {}) {
    const old = this.objects.get(key);
    if (options.onlyIf?.etagMatches && options.onlyIf.etagMatches !== old?.etag) return null;
    if (options.onlyIf?.etagDoesNotMatch === '*' && old) return null;
    if (this.failNextWrite) { this.failNextWrite = false; return null; }
    const bytes = typeof value === 'string' ? new TextEncoder().encode(value) : value instanceof ReadableStream ? new Uint8Array(await new Response(value).arrayBuffer()) : new Uint8Array(value);
    const record = { bytes, etag: String(++this.sequence), size: bytes.length, httpMetadata: options.httpMetadata, uploaded: new Date() };
    this.objects.set(key, record); return record;
  }
  async get(key, options = {}) {
    const record = this.objects.get(key); if (!record) return null;
    const bytes = options.range ? record.bytes.slice(options.range.offset, options.range.offset + options.range.length) : record.bytes;
    return { ...record, body: new Blob([bytes]).stream(), json: async () => JSON.parse(new TextDecoder().decode(bytes)), arrayBuffer: async () => bytes.slice().buffer };
  }
  async head(key) { return this.objects.get(key) ?? null; }
  async delete(keys) { for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key); }
  async list() { return { objects: [...this.objects].map(([key, object]) => ({ key, ...object })), truncated: false }; }
}
export const meta = { title: 'Saigon', description: 'Night streets', category: 'Street', date: '2026-11-20', linkUrl: null, width: 4000, height: 2667, featured: false };
export const photo = id => ({ ...meta, id, thumbnailUrl: `https://img.example.com/images/2026/${id}/thumb.webp`, mediumUrl: `https://img.example.com/images/2026/${id}/medium.webp`, imageUrl: `https://img.example.com/images/2026/${id}/large.webp` });
export const environment = () => ({ ORIGINALS: new Bucket(), PUBLIC: new Bucket(), SESSION_SECRET: 'test-only-secret-that-is-at-least-32-characters', APP_ORIGIN: 'https://portfolio.example.com', PUBLIC_IMAGE_BASE_URL: 'https://img.example.com', R2_ACCOUNT_ID: 'test', ORIGINALS_BUCKET_NAME: 'portfolio-originals', R2_ACCESS_KEY_ID: 'test-access', R2_SECRET_ACCESS_KEY: 'test-secret' });
