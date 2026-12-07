import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pbkdf2Sync } from 'node:crypto';
import { login, session, logout } from '../src/auth.ts';
import { environment } from './helpers.mjs';
function envWithPassword() {
  const env = environment(); const salt = Buffer.alloc(32, 7);
  env.ADMIN_PASSWORD_SALT = salt.toString('base64');
  env.ADMIN_PASSWORD_HASH = pbkdf2Sync('test-password', salt, 600000, 32, 'sha256').toString('base64');
  return env;
}
const request = () => new Request('https://portfolio.example.com/api/admin/login');
test('login signs a secure cookie, rejects tampering, and logout revokes copied cookies', async () => {
  const env = envWithPassword();
  const response = await login(request(), env, { password: 'test-password' });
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
