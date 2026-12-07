import { test } from 'node:test';
import assert from 'node:assert/strict';
import { metadata, validateManifest, updateManifest, readManifest } from '../src/catalog.ts';
import { environment, meta, photo } from './helpers.mjs';

test('metadata rejects invalid dates, dimensions, links and empty categories', () => {
  assert.deepEqual(metadata(meta), meta);
  for (const patch of [{ date: '2026-02-30' }, { width: -1 }, { width: 30000, height: 30000 }, { linkUrl: 'javascript:alert(1)' }, { category: '  ' }]) assert.throws(() => metadata({ ...meta, ...patch }));
});
test('manifest rejects duplicate IDs and unsafe URLs', () => {
  const manifest = { version: 1, updatedAt: new Date().toISOString(), photos: [photo('one'), photo('one')] };
  assert.throws(() => validateManifest(manifest));
  manifest.photos = [{ ...photo('one'), imageUrl: 'http://unsafe.test/a' }];
  assert.throws(() => validateManifest(manifest));
});
test('concurrent manifest updates preserve both photos and deterministic sort', async () => {
  const env = environment();
  await Promise.all([updateManifest(env, photos => [...photos, photo('two')]), updateManifest(env, photos => [...photos, photo('one')])]);
  assert.deepEqual((await readManifest(env)).manifest.photos.map(p => p.id), ['one', 'two']);
});
test('a conflicting write is retried without losing the edit', async () => {
  const env = environment(); env.PUBLIC.failNextWrite = true;
  await updateManifest(env, photos => [...photos, photo('one')]);
  assert.equal((await readManifest(env)).manifest.photos.length, 1);
});
