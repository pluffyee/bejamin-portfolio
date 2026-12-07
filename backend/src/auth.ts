import { assert, HttpError, type Env } from './types.ts';
const COOKIE = '__Host-portfolio_session';
const TTL = 12 * 60 * 60;
const encode = (value: Uint8Array) => btoa(String.fromCharCode(...value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (value: string) => Uint8Array.from(atob(value.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
async function signingKey(env: Env) {
  assert(env.SESSION_SECRET?.length >= 32, 'Session secret is not configured', 503);
  return crypto.subtle.importKey('raw', new TextEncoder().encode(env.SESSION_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}
export async function session(request: Request, env: Env): Promise<string> {
  const token = request.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);
  assert(token && token.length < 1024, 'Authentication required', 401);
  try {
    const [id, exp, signature, extra] = token.split('.');
    assert(!extra && /^[a-f0-9-]{36}$/.test(id) && /^\d+$/.test(exp) && Number(exp) > Date.now() / 1000, 'Session expired', 401);
    assert(await crypto.subtle.verify('HMAC', await signingKey(env), decode(signature), new TextEncoder().encode(`${id}.${exp}`)), 'Invalid session', 401);
    assert(await env.ORIGINALS.head(`_sessions/${id}`), 'Session expired', 401);
    return id;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(401, 'Invalid session');
  }
}
export async function login(request: Request, env: Env, body: Record<string, unknown>) {
  // R2 conditional writes make the limit shared across isolates and data centers.
  const ip = request.headers.get('CF-Connecting-IP') || 'local';
  const hash = encode(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip))));
  const key = `_limits/${hash}`;
  let failures = 0;
  let acquired = false;
  for (let attempt = 0; attempt < 8; attempt++) {
    const old = await env.ORIGINALS.get(key);
    const state = old ? await old.json<{ attempts: number; reset: number; next: number }>() : null;
    const active = state && state.reset > Date.now() ? state : { attempts: 0, reset: Date.now() + 900000, next: 0 };
    if (active.attempts >= 10 || active.next > Date.now()) throw new HttpError(429, 'Too many login attempts; try again later');
    failures = active.attempts;
    const result = await env.ORIGINALS.put(key, JSON.stringify({ attempts: failures + 1, reset: active.reset, next: Date.now() + (failures >= 3 ? Math.min(30000, 1000 * 2 ** (failures - 3)) : 0) }), { onlyIf: old ? { etagMatches: old.etag } : { etagDoesNotMatch: '*' } });
    if (result) { acquired = true; break; }
  }
  assert(acquired, 'Too many login attempts; try again later', 429);
  assert(typeof body.password === 'string' && body.password.length > 0 && body.password.length <= 256, 'Invalid password', 401);
  assert(env.ADMIN_PASSWORD_SALT && env.ADMIN_PASSWORD_HASH, 'Password is not configured', 503);
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(body.password), 'PBKDF2', false, ['deriveBits']);
  let actual: Uint8Array;
  try {
    actual = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', iterations: 600000, salt: decode(env.ADMIN_PASSWORD_SALT) }, material, 256));
  } catch (error) {
    // Production Workers can cap native PBKDF2 at 100k, unlike local workerd.
    // Preserve the exact standard 600k hash using an audited JS implementation.
    if (!(error instanceof Error) || error.name !== 'NotSupportedError') throw error;
    const [{ pbkdf2Async }, { sha256 }] = await Promise.all([import('@noble/hashes/pbkdf2.js'), import('@noble/hashes/sha2.js')]);
    actual = await pbkdf2Async(sha256, new TextEncoder().encode(body.password), decode(env.ADMIN_PASSWORD_SALT), { c: 600000, dkLen: 32 });
  }
  const expected = decode(env.ADMIN_PASSWORD_HASH);
  let difference = expected.length ^ actual.length;
  for (let i = 0; i < actual.length; i++) difference |= actual[i] ^ (expected[i] ?? 0);
  assert(difference === 0, 'Invalid password', 401);
  const id = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + TTL;
  const data = `${id}.${exp}`;
  const signature = encode(new Uint8Array(await crypto.subtle.sign('HMAC', await signingKey(env), new TextEncoder().encode(data))));
  await env.ORIGINALS.put(`_sessions/${id}`, JSON.stringify({ expiresAt: exp * 1000 }));
  return new Response(JSON.stringify({ authenticated: true, expiresAt: new Date(exp * 1000).toISOString() }), { headers: { 'Content-Type': 'application/json', 'Set-Cookie': `${COOKIE}=${data}.${signature}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${TTL}` } });
}
export async function logout(env: Env, id: string) {
  await env.ORIGINALS.delete(`_sessions/${id}`);
  return new Response(null, { status: 204, headers: { 'Set-Cookie': `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0` } });
}
