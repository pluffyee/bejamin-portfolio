import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
const config = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
const vars = await readFile(new URL('../.dev.vars', import.meta.url), 'utf8');
const get = (text, name) => {
  const line = text.split(/\r?\n/).find(line => line.trim().startsWith(`${name}=`) || line.trim().startsWith(`${name} =`));
  return line?.slice(line.indexOf('=') + 1).trim().replace(/^['"]|['"]$/g, '');
};
const account = get(vars, 'R2_ACCOUNT_ID') || get(config, 'R2_ACCOUNT_ID');
const publicMode = process.argv.includes('--public');
const publicBinding = config.split('[[r2_buckets]]').slice(1).find(block => get(block, 'binding') === 'PUBLIC');
const bucket = publicMode ? get(publicBinding || '', 'bucket_name') : get(vars, 'ORIGINALS_BUCKET_NAME') || get(config, 'ORIGINALS_BUCKET_NAME');
const methods = publicMode ? ['GET', 'HEAD'] : ['PUT'];
const headers = publicMode ? [] : ['Content-Type', 'If-None-Match'];
const originIndex = process.argv.indexOf('--origin');
const origin = originIndex >= 0 ? process.argv[originIndex + 1] : get(vars, 'APP_ORIGIN') || get(config, 'APP_ORIGIN');
if (!account || !bucket || !origin || new URL(origin).origin !== origin) throw new Error('Configure a valid account, private bucket and exact APP_ORIGIN.');
let token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) {
  const paths = [join(process.env.APPDATA || homedir(), 'xdg.config', '.wrangler', 'config', 'default.toml'), join(homedir(), '.wrangler', 'config', 'default.toml'), join(homedir(), '.config', '.wrangler', 'config', 'default.toml')];
  for (const path of paths) {
    try { token = get(await readFile(path, 'utf8'), 'oauth_token'); if (token) break; } catch {}
  }
}
if (!token) throw new Error('Run npx wrangler login first, or set CLOUDFLARE_API_TOKEN with R2 admin permissions.');
const endpoint = `https://api.cloudflare.com/client/v4/accounts/${account}/r2/buckets/${encodeURIComponent(bucket)}/cors`;
async function call(method, body) {
  const response = await fetch(endpoint, { method, headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  if (method === 'GET' && response.status === 404 && data.errors?.some(e => /CORS configuration does not exist/i.test(e.message))) return { rules: [] };
  if (!response.ok || !data.success) throw new Error(`Cloudflare CORS ${method}: HTTP ${response.status}. ${data.errors?.map(e => e.message).join('; ') || 'Check Wrangler login and R2 admin permissions.'}`);
  return data.result;
}
const current = await call('GET');
const rules = current?.rules || [];
const covers = rules.some(rule => rule.allowed?.origins?.some(o => o === origin || o === '*') && methods.every(method => rule.allowed?.methods?.includes(method)) && headers.every(header => rule.allowed?.headers?.some(h => h === '*' || h.toLowerCase() === header.toLowerCase())));
console.log(JSON.stringify({ bucket, origin, existingRules: rules, corsConfigured: covers }, null, 2));
if (!covers && process.argv.includes('--apply')) {
  rules.push({ allowed: { origins: [origin], methods, headers }, exposeHeaders: ['ETag'], maxAgeSeconds: 3600 });
  await call('PUT', { rules });
  console.log('CORS rule added. Existing rules preserved. Allow up to 30 seconds for propagation.');
} else if (!covers) console.log('Run again with --apply to add the required rule while preserving existing rules.');
else console.log('The required CORS rule is already present.');
