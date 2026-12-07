import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { environment, meta, photo } from './helpers.mjs';
import { updateManifest, readManifest } from '../src/catalog.ts';
// Registry access is unnecessary for these tests. Signing itself is delegated to
// aws4fetch in production and deliberately not mocked into a passing result.
const hooks = registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'aws4fetch') return { url: 'data:text/javascript,export class AwsClient { sign() { throw new Error("Presigning requires installed aws4fetch"); } }', shortCircuit: true };
  return next(specifier, context);
} });
const { default: worker } = await import('../src/index.ts');
const { confirm } = await import('../src/uploads.ts');
const { connection } = await import('../src/connection.ts');
hooks.deregister();

test('connection diagnostics require authentication and never expose credentials', async () => {
  const { env, cookie } = await authenticatedEnv();
  env.R2_ACCESS_KEY_ID = 'bucket-scoped-r2-access-key';
  env.R2_SECRET_ACCESS_KEY = 'bucket-scoped-r2-secret';
  assert.equal((await call(env, '', 'connection')).status, 401);
  const response = await call(env, cookie, 'connection');
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.ok, false);
  assert.equal(body.checks.find(c => c.name === 'Cloudflare R2 credentials').ok, false);
  const text = JSON.stringify(body);
  assert.ok(!text.includes(env.R2_SECRET_ACCESS_KEY));
  assert.ok(!text.includes(env.SESSION_SECRET));
});
test('connection probes distinguish live S3 success, rejected keys and bucket binding failure', async () => {
  const env = environment();
  env.PUBLIC_IMAGE_BASE_URL = 'https://images.portfolio.test';
  const request = new Request('http://localhost:8787/api/admin/connection');
  const success = await connection(env, request, async () => new Response('<ListBucketResult/>'));
  assert.equal(success.ok, true); assert.equal(success.local, true);
  assert.equal(success.manifestUrl, 'https://images.portfolio.test/data/photos.json');
  const rejected = await connection(env, request, async () => new Response(null, { status: 403 }));
  assert.equal(rejected.ok, false);
  assert.match(rejected.checks.find(c => c.name === 'Cloudflare R2 credentials').detail, /HTTP 403/);
  env.PUBLIC.list = async () => { throw new Error('private infrastructure error'); };
  const broken = await connection(env, request, async () => new Response('ok'));
  assert.equal(broken.checks.find(c => c.name === 'Public bucket binding').ok, false);
  assert.ok(!JSON.stringify(broken).includes('private infrastructure error'));
});

async function authenticatedEnv() {
  const env = environment(); const id = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${exp}`))).toString('base64url');
  await env.ORIGINALS.put(`_sessions/${id}`, '{}');
  return { env, cookie: `__Host-portfolio_session=${id}.${exp}.${signature}` };
}
function call(env, cookie, path, method = 'GET', body, origin = env.APP_ORIGIN) {
  const headers = { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' };
  return worker.fetch(new Request(`https://portfolio.example.com/api/admin/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
}
test('API requires authentication and rejects foreign origins and non-HTTPS requests', async () => {
  const { env, cookie } = await authenticatedEnv();
  assert.equal((await call(env, '', 'photos')).status, 401);
  assert.equal((await call(env, cookie, 'photos', 'GET', undefined, 'https://attacker.example')).status, 403);
  assert.equal((await worker.fetch(new Request('http://portfolio.example.com/api/admin/session'), env)).status, 403);
  const response = await call(env, cookie, 'session');
  assert.equal(response.status, 200); assert.equal(response.headers.get('Cache-Control'), 'no-store');
});
test('metadata editing, filtering, stats and retryable deletion preserve manifest integrity', async () => {
  const { env, cookie } = await authenticatedEnv();
  await updateManifest(env, () => [photo('one'), photo('two')]);
  let response = await call(env, cookie, 'photos/one', 'PATCH', { title: 'New name', featured: true });
  assert.equal(response.status, 200); assert.equal((await response.json()).photo.title, 'New name');
  assert.equal((await (await call(env, cookie, 'photos?q=new')).json()).photos.length, 1);
  assert.equal((await (await call(env, cookie, 'stats')).json()).totalPhotos, 2);
  assert.equal((await call(env, cookie, 'photos/one', 'PATCH', { imageUrl: 'https://evil.example' })).status, 400);
  assert.equal((await call(env, cookie, 'photos/one', 'DELETE')).status, 204);
  assert.equal((await call(env, cookie, 'photos/one', 'DELETE')).status, 204);
  assert.equal((await readManifest(env)).manifest.photos.length, 1);
  await assert.rejects(() => confirm(env, 'one'), { status: 410 });
});
test('incomplete uploads never publish and confirmation is retryable for an already published photo', async () => {
  const env = environment(); const id = crypto.randomUUID();
  await env.ORIGINALS.put(`_uploads/${id}`, JSON.stringify({ id, metadata: meta, expiresAt: Date.now() + 60000, files: { original: { size: 100, contentType: 'image/jpeg' } }, keys: { original: 'missing' } }));
  await assert.rejects(() => confirm(env, id), { status: 400 });
  assert.equal((await readManifest(env)).manifest.photos.length, 0);
  await updateManifest(env, () => [photo(id)]);
  assert.equal((await confirm(env, id)).id, id);
});
test('API rejects malformed JSON and immutable dimension changes', async () => {
  const { env, cookie } = await authenticatedEnv();
  const response = await worker.fetch(new Request('https://portfolio.example.com/api/admin/confirm-upload', { method: 'POST', headers: { Cookie: cookie, Origin: env.APP_ORIGIN, 'Content-Type': 'application/json' }, body: '{' }), env);
  assert.equal(response.status, 400);
  await updateManifest(env, () => [photo('one')]);
  assert.equal((await call(env, cookie, 'photos/one', 'PATCH', { width: 1 })).status, 400);
});
test('complete uploads publish all variants once, and invalid dimensions never reach public storage', async () => {
  const env = environment();
  const frame = (width, height) => {
    const bytes = Buffer.alloc(30); bytes.write('RIFF'); bytes.writeUInt32LE(22, 4); bytes.write('WEBP', 8);
    bytes.write('VP8 ', 12); bytes.writeUInt32LE(10, 16); bytes.set([0x9d, 1, 0x2a], 23);
    bytes.writeUInt16LE(width, 26); bytes.writeUInt16LE(height, 28); return bytes;
  };
  async function stage(invalid = false) {
    const id = crypto.randomUUID(); const keys = {}; const files = {};
    for (const [variant, width, height] of [['original', 4000, 2667], ['thumb', invalid ? 481 : 480, 320], ['medium', 1200, 800], ['large', 2400, 1600]]) {
      const bytes = frame(width, height); keys[variant] = `_staging/${id}/${variant}.webp`;
      files[variant] = { size: bytes.length, contentType: 'image/webp' };
      await env.ORIGINALS.put(keys[variant], bytes, { httpMetadata: { contentType: 'image/webp' } });
    }
    await env.ORIGINALS.put(`_uploads/${id}`, JSON.stringify({ id, metadata: meta, files, keys, expiresAt: Date.now() + 60000 }));
    return id;
  }
  const invalid = await stage(true);
  await assert.rejects(() => confirm(env, invalid), { status: 400 });
  assert.equal(env.PUBLIC.objects.size, 0);
  const valid = await stage();
  const result = await confirm(env, valid);
  assert.equal(result.id, valid); assert.equal(env.PUBLIC.objects.size, 4);
  await confirm(env, valid);
  assert.equal((await readManifest(env)).manifest.photos.length, 1);
  assert.ok((await env.PUBLIC.head(`images/2026/${valid}/large.webp`)).httpMetadata.cacheControl.includes('immutable'));
});
