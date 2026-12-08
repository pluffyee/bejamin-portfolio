import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
// Use the frontend compiler after installation; the existing backend compiler
// also lets these tests run in a workspace with registry access disabled.
let ts;
try { ts = (await import('typescript')).default; }
catch { ts = (await import('../backend/node_modules/typescript/lib/typescript.js')).default; }
const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('.') && context.parentURL) {
      const candidate = new URL(`${specifier}.ts`, context.parentURL);
      if (existsSync(candidate)) return next(candidate.href, context);
    }
    return next(specifier, context);
  },
  load(url, context, next) {
    if (url.endsWith('.ts')) return { format: 'module', shortCircuit: true, source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText };
    return next(url, context);
  }
});
const { api, ApiError } = await import('../src/api.ts');
const { authorize, put, retry, prepare } = await import('../src/upload.ts');
const { galleryImage, resolutionWarning } = await import('../src/photoPresentation.ts');
const savedFetch = globalThis.fetch;
test('admin API includes cookies and JSON, but upload authorization includes no credentials in its payload', async () => {
  const calls = [];
  globalThis.fetch = async (url, options) => { calls.push({ url, options }); return Response.json({ id: 'reservation', uploads: [] }); };
  try {
    const files = Object.fromEntries(['original', 'thumb', 'medium', 'large'].map(v => [v, new Blob(['bytes'], { type: 'image/webp' })]));
    await authorize({ width: 480, height: 320, files }, { title: 'Test' }, new AbortController().signal);
    assert.equal(calls[0].url, '/api/admin/upload-url'); assert.equal(calls[0].options.credentials, 'include');
    const body = JSON.parse(calls[0].options.body);
    assert.equal(body.metadata.width, 480); assert.equal(body.files.thumb.contentType, 'image/webp'); assert.equal(body.files.thumb.size, 5);
  } finally { globalThis.fetch = savedFetch; }
});
test('validation failures do not retry and an aborted operation never starts', async () => {
  let calls = 0; const signal = new AbortController().signal;
  await assert.rejects(() => retry(async () => { calls++; throw new ApiError(400, 'Invalid image'); }, signal), { status: 400 });
  assert.equal(calls, 1);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => retry(async () => { calls++; }, controller.signal), { name: 'AbortError' });
  assert.equal(calls, 1);
  await assert.rejects(() => prepare(new File([''], 'a.jpg'), controller.signal), { name: 'AbortError' });
});
test('direct storage upload sends exact signed headers, excludes cookies and accepts write-once retry responses', async () => {
  const original = globalThis.XMLHttpRequest; let sent;
  class XHR {
    upload = {}; headers = {}; status = 412;
    open(method, url) { this.method = method; this.url = url; }
    setRequestHeader(key, value) { this.headers[key] = value; }
    send(blob) { sent = this; this.blob = blob; queueMicrotask(() => this.onload()); }
  }
  globalThis.XMLHttpRequest = XHR;
  try {
    let loaded = 0; const blob = new Blob(['abc'], { type: 'image/webp' });
    await put('https://bucket.example/image', { 'Content-Type': 'image/webp', 'If-None-Match': '*' }, blob, new AbortController().signal, bytes => { loaded = bytes; });
    assert.equal(sent.withCredentials, false); assert.equal(sent.method, 'PUT'); assert.equal(sent.headers['If-None-Match'], '*'); assert.equal(loaded, 3);
  } finally { globalThis.XMLHttpRequest = original; }
});
test('API errors preserve backend messages', async () => {
  globalThis.fetch = async () => Response.json({ error: { message: 'Too many login attempts; try again later' } }, { status: 429 });
  try { await assert.rejects(() => api('login', 'POST', { password: 'bad' }), { status: 429, message: 'Too many login attempts; try again later' }); }
  finally { globalThis.fetch = savedFetch; }
});

test('image worker preserves aspect ratio, avoids upscaling and closes decoded images', async () => {
  const originals = { self: globalThis.self, createImageBitmap: globalThis.createImageBitmap, OffscreenCanvas: globalThis.OffscreenCanvas };
  let result; let closed = false; const encodes = []; const contexts = [];
  globalThis.self = { postMessage: value => { result = value; } };
  globalThis.createImageBitmap = async () => ({ width: 800, height: 533, close() { closed = true; } });
  globalThis.OffscreenCanvas = class {
    constructor(width, height) { this.width = width; this.height = height; }
    getContext() { const context = { drawImage() {} }; contexts.push(context); return context; }
    async convertToBlob(options) { encodes.push([this.width, this.height, options.quality]); return new Blob(['image'], { type: options.type }); }
  };
  try {
    await import('../src/workers/image.worker.ts');
    await globalThis.self.onmessage({ data: new File(['original'], 'a.jpg', { type: 'image/jpeg' }) });
    assert.deepEqual(encodes, [[480, 320, .85], [800, 533, .92], [800, 533, .96]]);
    assert.ok(contexts.every(context => context.imageSmoothingEnabled && context.imageSmoothingQuality === 'high'));
    assert.equal(result.result.width, 800); assert.equal(result.result.files.large.type, 'image/webp'); assert.equal(closed, true);
    await globalThis.self.onmessage({ data: new File(['bad'], 'script.svg', { type: 'image/svg+xml' }) });
    assert.match(result.error, /JPEG, PNG or WebP/);
  } finally { Object.assign(globalThis, originals); }
});

test('gallery advertises actual image widths and uses the best export when variants have equal dimensions', () => {
  const photo = { width: 474, height: 283, mediumUrl: '/medium.webp', imageUrl: '/large.webp' };
  const small = galleryImage(photo);
  assert.equal(small.srcSet, '/large.webp 474w');
  assert.equal(small.width, 474); assert.equal(small.height, 283);
  assert.ok(small.sizes.includes('474px'));
  const large = galleryImage({ ...photo, width: 6000, height: 4000 });
  assert.equal(large.srcSet, '/medium.webp 1200w, /large.webp 2400w');
  assert.equal(large.width, 2400); assert.equal(large.height, 1600);
  const between = galleryImage({ ...photo, width: 1800, height: 1200 });
  assert.equal(between.srcSet, '/medium.webp 1200w, /large.webp 1800w');
  assert.match(resolutionWarning(474, 283), /full-size original/);
  assert.equal(resolutionWarning(1200, 1800), null);
});
// Keep the loader through test execution because the worker is imported lazily.
process.on('exit', () => hooks.deregister());
