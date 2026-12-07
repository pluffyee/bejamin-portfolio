import { AwsClient } from 'aws4fetch';
import { assert, type Env, type FileSpec, type Photo, type Ticket, type Variant } from './types.ts';
import { metadata, readManifest, updateManifest } from './catalog.ts';
import { originalType, originalDimensions, webpDimensions } from './images.ts';
const variants: Variant[] = ['original', 'thumb', 'medium', 'large'];
const limits = { original: 50 * 1024 * 1024, thumb: 2 * 1024 * 1024, medium: 8 * 1024 * 1024, large: 20 * 1024 * 1024 };
export async function authorize(env: Env, body: Record<string, unknown>) {
  const meta = metadata(body.metadata);
  assert(body.files && typeof body.files === 'object', 'Missing files');
  const files = {} as Record<Variant, FileSpec>;
  const id = crypto.randomUUID();
  const keys = {} as Record<Variant, string>;
  const year = meta.date.slice(0, 4);
  for (const variant of variants) {
    const spec = (body.files as Record<string, FileSpec>)[variant];
    assert(spec && Number.isInteger(spec.size) && spec.size > 0 && spec.size <= limits[variant], `Invalid ${variant} size`);
    assert(variant === 'original' ? ['image/jpeg', 'image/png', 'image/webp'].includes(spec.contentType) : spec.contentType === 'image/webp', `Invalid ${variant} type`);
    files[variant] = { size: spec.size, contentType: spec.contentType };
    keys[variant] = variant === 'original' ? `${year}/${id}/original` : `_staging/${id}/${variant}.webp`;
  }
  const ticket: Ticket = { id, metadata: meta, files, keys, expiresAt: Date.now() + 3600000, createdAt: new Date().toISOString() };
  assert(await env.ORIGINALS.put(`_uploads/${id}`, JSON.stringify(ticket), { onlyIf: { etagDoesNotMatch: '*' } }), 'Upload ID conflict', 409);
  const signer = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto' });
  const uploads = await Promise.all(variants.map(async variant => {
    const url = new URL(`https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${env.ORIGINALS_BUCKET_NAME}/${keys[variant]}`);
    url.searchParams.set('X-Amz-Expires', '900');
    const headers = { 'Content-Type': files[variant].contentType, 'If-None-Match': '*' };
    const signed = await signer.sign(new Request(url, { method: 'PUT', headers }), { aws: { signQuery: true, allHeaders: true } });
    return { variant, url: signed.url, method: 'PUT', headers, size: files[variant].size };
  }));
  return { id, expiresAt: new Date(ticket.expiresAt).toISOString(), urlExpiresIn: 900, uploads };
}
export async function confirm(env: Env, id: string): Promise<Photo> {
  assert(!await env.ORIGINALS.head(`_deleted/${id}`), 'Photo was deleted', 410);
  const object = await env.ORIGINALS.get(`_uploads/${id}`);
  if (!object) {
    const existing = (await readManifest(env)).manifest.photos.find(p => p.id === id);
    assert(existing, 'Upload not found', 404); return existing;
  }
  const ticket = await object.json<Ticket>();
  const existing = (await readManifest(env)).manifest.photos.find(p => p.id === id);
  if (existing) return existing;
  assert(ticket.expiresAt > Date.now(), 'Upload expired; request a new upload', 410);
  const original = await env.ORIGINALS.head(ticket.keys.original);
  assert(original && original.size === ticket.files.original.size && original.httpMetadata?.contentType === ticket.files.original.contentType, 'Original missing or does not match authorization');
  const signature = await env.ORIGINALS.get(ticket.keys.original, { range: { offset: 0, length: Math.min(original.size, 1024 * 1024) } });
  assert(signature, 'Original missing');
  const header = new Uint8Array(await signature.arrayBuffer());
  assert(originalType(header) === ticket.files.original.contentType, 'Invalid original image content');
  let dimensions;
  try { dimensions = originalDimensions(header); } catch { assert(false, 'Unsupported or invalid original image header'); }
  // EXIF auto-rotation can swap the axes in browser-generated derivatives.
  assert((dimensions.width === ticket.metadata.width && dimensions.height === ticket.metadata.height) || (dimensions.height === ticket.metadata.width && dimensions.width === ticket.metadata.height), 'Original dimensions do not match metadata');
  const publicKeys = { thumb: `images/${ticket.metadata.date.slice(0, 4)}/${id}/thumb.webp`, medium: `images/${ticket.metadata.date.slice(0, 4)}/${id}/medium.webp`, large: `images/${ticket.metadata.date.slice(0, 4)}/${id}/large.webp` };
  // Validate ALL derivatives before making any public. Buffer one bounded derivative at a time.
  for (const variant of ['thumb', 'medium', 'large'] as const) {
    const file = await env.ORIGINALS.get(ticket.keys[variant]);
    assert(file && file.size === ticket.files[variant].size && file.size <= limits[variant] && file.httpMetadata?.contentType === 'image/webp', `${variant} missing or invalid`);
    const dimensions = webpDimensions(new Uint8Array(await file.arrayBuffer()));
    const width = Math.min({ thumb: 480, medium: 1200, large: 2400 }[variant], ticket.metadata.width);
    const height = Math.max(1, Math.round(ticket.metadata.height * width / ticket.metadata.width));
    assert(dimensions.width === width && Math.abs(dimensions.height - height) <= 1, `Invalid ${variant} dimensions`);
  }
  for (const variant of ['thumb', 'medium', 'large'] as const) {
    const file = await env.ORIGINALS.get(ticket.keys[variant]);
    assert(file, 'Upload missing');
    // Upload URLs are write-once, so validated bytes cannot change between reads.
    await env.PUBLIC.put(publicKeys[variant], file.body, { onlyIf: { etagDoesNotMatch: '*' }, httpMetadata: { contentType: 'image/webp', cacheControl: 'public, max-age=31536000, immutable' } });
  }
  const base = env.PUBLIC_IMAGE_BASE_URL.replace(/\/$/, '');
  assert(new URL(base).protocol === 'https:', 'Public image domain must use HTTPS', 503);
  const photo: Photo = { ...ticket.metadata, id, thumbnailUrl: `${base}/${publicKeys.thumb}`, mediumUrl: `${base}/${publicKeys.medium}`, imageUrl: `${base}/${publicKeys.large}` };
  await updateManifest(env, async photos => {
    assert(!await env.ORIGINALS.head(`_deleted/${id}`), 'Photo was deleted', 410);
    return photos.some(p => p.id === id) ? photos : [...photos, photo];
  });
  // Keep the ticket until expiration for recoverable retries. Staging is cleaned by lifecycle rules.
  return photo;
}
