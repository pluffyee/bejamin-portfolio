import { assert, HttpError, type Env } from './types.ts';
import { login, logout, session } from './auth.ts';
import { metadata, readManifest, updateManifest } from './catalog.ts';
import { authorize, confirm } from './uploads.ts';
import { connection } from './connection.ts';

async function jsonBody(request: Request): Promise<Record<string, unknown>> {
  assert(request.headers.get('Content-Type')?.split(';')[0].trim() === 'application/json', 'Use application/json', 415);
  assert(Number(request.headers.get('Content-Length') || 0) <= 32768, 'Request too large', 413);
  assert(request.body, 'Missing request body');
  const reader = request.body.getReader();
  const decoder = new TextDecoder(); let text = ''; let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.length; assert(size <= 32768, 'Request too large', 413);
      text += decoder.decode(value, { stream: true });
    }
    const body = JSON.parse(text + decoder.decode());
    assert(body && typeof body === 'object' && !Array.isArray(body), 'Invalid JSON object'); return body;
  } catch (error) { if (error instanceof HttpError) throw error; throw new HttpError(400, 'Invalid JSON'); }
  finally { reader.releaseLock(); }
}
const json = (value: unknown, status = 200) => Response.json(value, { status });
async function dispatch(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const local = ['localhost', '127.0.0.1'].includes(url.hostname);
  assert(url.protocol === 'https:' || local, 'HTTPS required', 403);
  const origin = request.headers.get('Origin');
  if (origin) assert(origin === env.APP_ORIGIN, 'Origin not allowed', 403);
  if (request.method === 'OPTIONS') {
    assert(origin === env.APP_ORIGIN, 'Origin not allowed', 403);
    return new Response(null, { status: 204 });
  }
  if (!['GET', 'HEAD'].includes(request.method)) assert(origin === env.APP_ORIGIN, 'Origin required for state changes', 403);
  const path = url.pathname.replace(/\/$/, '');
  if (path === '/api/admin/login' && request.method === 'POST') return login(request, env, await jsonBody(request));
  assert(path.startsWith('/api/admin/'), 'Not found', 404);
  const sessionId = await session(request, env);
  if (path === '/api/admin/connection' && request.method === 'GET') return json(await connection(env, request));
  if (path === '/api/admin/session' && request.method === 'GET') return json({ authenticated: true });
  if (path === '/api/admin/logout' && request.method === 'POST') return logout(env, sessionId);
  if (path === '/api/admin/upload-url' && request.method === 'POST') return json(await authorize(env, await jsonBody(request)), 201);
  if (path === '/api/admin/confirm-upload' && request.method === 'POST') {
    const body = await jsonBody(request); assert(typeof body.id === 'string' && /^[a-f0-9-]{36}$/.test(body.id), 'Invalid upload ID');
    return json({ photo: await confirm(env, body.id) });
  }
  if (path === '/api/admin/photos' && request.method === 'GET') {
    const { manifest } = await readManifest(env);
    const q = (url.searchParams.get('q') || '').toLowerCase(); const category = url.searchParams.get('category');
    return json({ ...manifest, photos: manifest.photos.filter(p => p.title.toLowerCase().includes(q) && (!category || p.category === category)) });
  }
  const match = path.match(/^\/api\/admin\/photos\/([a-zA-Z0-9-]{1,80})$/);
  if (match && request.method === 'PATCH') {
    const patch = await jsonBody(request);
    assert(Object.keys(patch).length > 0 && Object.keys(patch).every(k => ['title', 'description', 'category', 'date', 'linkUrl', 'featured'].includes(k)), 'Only editable metadata fields are allowed');
    const manifest = await updateManifest(env, photos => {
      assert(photos.some(p => p.id === match[1]), 'Photo not found', 404);
      return photos.map(p => p.id === match[1] ? { ...p, ...metadata({ ...p, ...patch }) } : p);
    });
    return json({ photo: manifest.photos.find(p => p.id === match[1]) });
  }
  if (match && request.method === 'DELETE') {
    // Remove from catalog before deleting files, so partial failures never leave broken catalog entries.
    const { manifest } = await readManifest(env);
    const deleted = await env.ORIGINALS.get(`_deleted/${match[1]}`);
    const photo = manifest.photos.find(p => p.id === match[1]) ?? (deleted ? await deleted.json<import('./types.ts').Photo>() : null);
    assert(photo, 'Photo not found', 404);
    await env.ORIGINALS.put(`_deleted/${match[1]}`, JSON.stringify(photo));
    await updateManifest(env, photos => photos.filter(p => p.id !== match[1]));
    const keys = [photo.thumbnailUrl, photo.mediumUrl, photo.imageUrl].map(u => new URL(u).pathname.slice(1));
    await env.PUBLIC.delete(keys);
    const year = new URL(photo.imageUrl).pathname.split('/').at(-3);
    await env.ORIGINALS.delete([`${year}/${match[1]}/original`, `_uploads/${match[1]}`, ...['thumb', 'medium', 'large'].map(v => `_staging/${match[1]}/${v}.webp`)]);
    return new Response(null, { status: 204 });
  }
  if (path === '/api/admin/stats' && request.method === 'GET') {
    const { manifest } = await readManifest(env);
    let totalStorageBytes = 0; let pendingUploads = 0; let failedUploads = 0;
    const uploadDates = new Map<string, number>();
    for (const bucket of [env.ORIGINALS, env.PUBLIC]) {
      let cursor: string | undefined;
      do {
        const page = await bucket.list({ cursor });
        for (const item of page.objects) {
          totalStorageBytes += item.size;
          const original = item.key.match(/^\d{4}\/([a-f0-9-]+)\/original$/);
          if (bucket === env.ORIGINALS && original) uploadDates.set(original[1], item.uploaded.getTime());
          if (bucket === env.ORIGINALS && item.key.startsWith('_uploads/')) {
            const id = item.key.slice('_uploads/'.length);
            if (!manifest.photos.some(p => p.id === id)) {
              if (Date.now() - item.uploaded.getTime() > 3600000) failedUploads++; else pendingUploads++;
            }
          }
        }
        cursor = page.truncated ? page.cursor : undefined;
      } while (cursor);
    }
    return json({ totalPhotos: manifest.photos.length, totalStorageBytes, categoryCount: new Set(manifest.photos.map(p => p.category)).size, categories: [...new Set(manifest.photos.map(p => p.category))].sort(), pendingUploads, failedUploads, recentUploads: [...manifest.photos].sort((a, b) => (uploadDates.get(b.id) || 0) - (uploadDates.get(a.id) || 0)).slice(0, 10) });
  }
  throw new HttpError(404, 'Not found');
}
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    let response: Response;
    try { response = await dispatch(request, env); }
    catch (error) {
      if (!(error instanceof HttpError)) console.error('Admin API failure', error instanceof Error ? error.name : 'Unknown');
      response = json({ error: { message: error instanceof HttpError ? error.message : 'Internal server error' } }, error instanceof HttpError ? error.status : 500);
    }
    response.headers.set('Cache-Control', 'no-store');
    response.headers.set('X-Content-Type-Options', 'nosniff');
    response.headers.set('Vary', 'Origin');
    if (request.headers.get('Origin') === env.APP_ORIGIN) {
      response.headers.set('Access-Control-Allow-Origin', env.APP_ORIGIN);
      response.headers.set('Access-Control-Allow-Credentials', 'true');
      response.headers.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      response.headers.set('Access-Control-Allow-Headers', 'Content-Type');
    }
    return response;
  }
};
