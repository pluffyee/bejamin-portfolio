import { assert, HttpError, type Env, type Manifest, type Metadata, type Photo } from './types.ts';
export const MANIFEST_KEY = 'data/photos.json';
export function metadata(value: unknown): Metadata {
  assert(value && typeof value === 'object' && !Array.isArray(value), 'Invalid metadata');
  const v = value as Record<string, unknown>;
  const text = (key: string, max: number, required = false) => {
    assert(typeof v[key] === 'string' && (v[key] as string).length <= max, `Invalid ${key}`);
    const result = (v[key] as string).trim();
    assert(!required || result.length > 0, `Missing ${key}`); return result;
  };
  const date = text('date', 10, true);
  assert(/^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0, 10) === date, 'Invalid date');
  assert(Number.isInteger(v.width) && Number.isInteger(v.height) && Number(v.width) > 0 && Number(v.height) > 0 && Number(v.width) <= 30000 && Number(v.height) <= 30000 && Number(v.width) * Number(v.height) <= 150_000_000, 'Invalid dimensions');
  assert(typeof v.featured === 'boolean', 'Invalid featured');
  assert(v.linkUrl === null || (typeof v.linkUrl === 'string' && v.linkUrl.length <= 2048 && https(v.linkUrl)), 'Invalid linkUrl');
  return { title: text('title', 200, true), description: text('description', 5000), category: text('category', 100, true), date, width: Number(v.width), height: Number(v.height), featured: v.featured, linkUrl: v.linkUrl as string | null };
}
function https(value: string): boolean {
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
}
export function validateManifest(value: unknown): Manifest {
  const m = value as Manifest;
  assert(m && m.version === 1 && typeof m.updatedAt === 'string' && Number.isFinite(Date.parse(m.updatedAt)) && Array.isArray(m.photos), 'Invalid stored manifest', 500);
  const ids = new Set<string>();
  for (const p of m.photos) {
    metadata(p);
    assert(typeof p.id === 'string' && /^[a-zA-Z0-9-]{1,80}$/.test(p.id) && !ids.has(p.id), 'Invalid or duplicate photo ID', 500);
    ids.add(p.id);
    assert([p.thumbnailUrl, p.mediumUrl, p.imageUrl].every(u => typeof u === 'string' && https(u)), 'Invalid image URL', 500);
  }
  return m;
}
export async function readManifest(env: Env): Promise<{ manifest: Manifest; etag?: string }> {
  const object = await env.PUBLIC.get(MANIFEST_KEY);
  if (!object) return { manifest: { version: 1, updatedAt: new Date().toISOString(), photos: [] } };
  return { manifest: validateManifest(await object.json()), etag: object.etag };
}
export async function updateManifest(env: Env, change: (photos: Photo[]) => Photo[] | Promise<Photo[]>): Promise<Manifest> {
  for (let attempt = 0; attempt < 6; attempt++) {
    const { manifest, etag } = await readManifest(env);
    manifest.photos = (await change(manifest.photos)).sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
    manifest.updatedAt = new Date().toISOString();
    validateManifest(manifest);
    const written = await env.PUBLIC.put(MANIFEST_KEY, JSON.stringify(manifest), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json; charset=utf-8', cacheControl: 'public, max-age=30, must-revalidate' }
    });
    if (written) return manifest;
  }
  throw new HttpError(409, 'Catalog changed concurrently; retry the request');
}
