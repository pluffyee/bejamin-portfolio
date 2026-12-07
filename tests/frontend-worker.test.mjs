import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../workers/frontend.mjs';

const origin = 'https://bejamin-portfolio.example.workers.dev';
const noAssets = { fetch() { assert.fail('API requests must not reach static assets'); } };

test('login reaches the backend with its original origin, password body and client IP; session cookie returns unchanged', async () => {
  const cookie = '__Host-portfolio_session=test; Path=/; HttpOnly; Secure; SameSite=Strict';
  const request = new Request(`${origin}/api/admin/login`, {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json', 'CF-Connecting-IP': '192.0.2.1' },
    body: JSON.stringify({ password: 'test-password' })
  });
  const response = await worker.fetch(request, {
    ASSETS: noAssets,
    ADMIN_API: { async fetch(forwarded) {
      assert.equal(forwarded.url, request.url);
      assert.equal(forwarded.method, 'POST');
      assert.equal(forwarded.headers.get('Origin'), origin);
      assert.equal(forwarded.headers.get('CF-Connecting-IP'), '192.0.2.1');
      assert.deepEqual(await forwarded.json(), { password: 'test-password' });
      return Response.json({ authenticated: true }, { headers: { 'Set-Cookie': cookie, 'Cache-Control': 'no-store' } });
    } }
  });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('Set-Cookie'), cookie);
  assert.equal(response.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(await response.json(), { authenticated: true });
});

test('authenticated API calls preserve query, cookies and upstream errors instead of returning the SPA', async () => {
  const request = new Request(`${origin}/api/admin/photos?q=street`, {
    headers: { Cookie: '__Host-portfolio_session=expired', 'Sec-Fetch-Mode': 'navigate' }
  });
  const response = await worker.fetch(request, {
    ASSETS: noAssets,
    ADMIN_API: { fetch(forwarded) {
      assert.equal(new URL(forwarded.url).searchParams.get('q'), 'street');
      assert.equal(forwarded.headers.get('Cookie'), '__Host-portfolio_session=expired');
      return Response.json({ error: { message: 'Session expired' } }, { status: 401 });
    } }
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: { message: 'Session expired' } });
});

test('portfolio, direct admin links and assets use static asset handling', async () => {
  for (const path of ['/', '/admin', '/admin/photos', '/assets/app.js']) {
    const response = await worker.fetch(new Request(`${origin}${path}`), {
      ADMIN_API: { fetch() { assert.fail('Page requests must not reach the admin backend'); } },
      ASSETS: { fetch(request) {
        assert.equal(new URL(request.url).pathname, path);
        return new Response('static response');
      } }
    });
    assert.equal(await response.text(), 'static response');
  }
});
