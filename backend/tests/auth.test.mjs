import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { login, session, logout } from '../src/auth.ts';
import { environment } from './helpers.mjs';
import { generateCredentials } from '../scripts/password.mjs';
const password = 'bejamin';
function envWithPassword() {
  const env = environment();
  env.ADMIN_PASSWORD_HASH = `sha256:${createHash('sha256').update(password).digest('hex')}`;
  return env;
}
const request = () => new Request('https://portfolio.example.com/api/admin/login');
test('login signs a secure cookie, rejects tampering, and logout revokes copied cookies', async () => {
  const env = envWithPassword();
  const response = await login(request(), env, { password });
  const cookie = response.headers.get('Set-Cookie');
  for (const flag of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Max-Age=43200']) assert.ok(cookie.includes(flag));
  const authenticated = new Request(request(), { headers: { Cookie: cookie.split(';')[0] } });
  const id = await session(authenticated, env);
  await assert.rejects(() => session(new Request(request(), { headers: { Cookie: cookie.split(';')[0] + 'x' } }), env), { status: 401 });
  await logout(env, id);
  await assert.rejects(() => session(authenticated, env), { status: 401 });
});
test('wrong password is generic and repeated attempts are delayed', async () => {
  const env = envWithPassword();
  for (let i = 0; i < 4; i++) await assert.rejects(() => login(request(), env, { password: 'wrong' }), { status: 401, message: 'Invalid password' });
  await assert.rejects(() => login(request(), env, { password: 'wrong' }), { status: 429 });
});
test('unauthenticated requests are denied', async () => {
  await assert.rejects(() => session(request(), environment()), { status: 401 });
});

test('bejamin credentials work without password derivation and use independent session secrets', async () => {
  const first = generateCredentials(); const second = generateCredentials();
  assert.equal(first.password, 'bejamin');
  assert.equal(first.hash, 'sha256:47eaef0e69da1762ef7f6da7bba1440c0d384f897e873d6f2a79f9ca5dc8d8f0');
  assert.equal(first.hash, second.hash);
  assert.ok(first.sessionSecret !== second.sessionSecret);
  assert.ok(Buffer.from(first.sessionSecret, 'base64url').length === 48);
  const env = environment(); env.ADMIN_PASSWORD_HASH = first.hash; env.SESSION_SECRET = first.sessionSecret;
  // The Free-plan path must not invoke expensive password derivation.
  const deriveBits = crypto.subtle.deriveBits;
  crypto.subtle.deriveBits = () => { throw new Error('Password derivation must not run'); };
  try {
    const response = await login(request(), env, { password: first.password });
    assert.equal(response.status, 200);
    const cookie = response.headers.get('Set-Cookie').split(';')[0];
    await session(new Request(request(), { headers: { Cookie: cookie } }), env);
  } finally { crypto.subtle.deriveBits = deriveBits; }
});

test('missing, malformed and legacy hashes fail closed with a configuration error', async () => {
  for (const hash of [undefined, 'invalid', Buffer.alloc(32, 7).toString('base64'), 'sha256:abcd']) {
    const env = envWithPassword(); env.ADMIN_PASSWORD_HASH = hash;
    await assert.rejects(() => login(request(), env, { password }), { status: 503 });
  }
});

test('the stored digest cannot itself be used as the password', async () => {
  const env = envWithPassword();
  await assert.rejects(() => login(request(), env, { password: env.ADMIN_PASSWORD_HASH }), { status: 401 });
});

test('rotating the session secret revokes an existing session', async () => {
  const env = envWithPassword();
  const response = await login(request(), env, { password });
  const cookie = response.headers.get('Set-Cookie').split(';')[0];
  env.SESSION_SECRET = 'different-session-secret-at-least-32-characters';
  await assert.rejects(() => session(new Request(request(), { headers: { Cookie: cookie } }), env), { status: 401 });
});
