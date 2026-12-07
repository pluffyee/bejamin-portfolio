import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
const root = fileURLToPath(new URL('../', import.meta.url));
const read = path => { try { return readFileSync(resolve(root, path), 'utf8'); } catch { return ''; } };
function variables(text) {
  const vars = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*(.*?)\s*$/);
    if (match) vars[match[1]] = match[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return vars;
}
const config = read('backend/wrangler.toml');
const backend = { ...variables(config.split('[vars]')[1]?.split('[[')[0] || ''), ...variables(read('backend/.dev.vars')) };
const frontend = { ...variables(read('.env')), ...variables(read('.env.local')) };
const placeholder = value => !value || /example\.com|replace-with|generate-with|bucket-scoped|random-secret/i.test(value);
let issues = 0;
const report = (ok, label, hint) => { console.log(`${ok ? 'OK' : 'TODO'}  ${label}${ok ? '' : ` — ${hint}`}`); if (!ok) issues++; };
console.log('Local setup check (secret values are never printed)');
for (const [directory, names] of [['', ['react', 'react-dom', 'vite', 'typescript', '@types/react', '@types/react-dom']], ['backend/', ['wrangler', 'typescript', 'aws4fetch', '@noble/hashes', '@cloudflare/workers-types']]]) {
  for (const name of names) report(existsSync(resolve(root, `${directory}node_modules/${name}/package.json`)), `${directory || 'frontend/'} ${name}`, `run npm install in ${directory || 'the repository root'}`);
}
report(existsSync(resolve(root, 'backend/.dev.vars')), 'backend/.dev.vars', 'copy backend/.dev.vars.example and fill in the values');
for (const name of ['ADMIN_PASSWORD_SALT', 'ADMIN_PASSWORD_HASH', 'SESSION_SECRET', 'R2_ACCOUNT_ID', 'ORIGINALS_BUCKET_NAME', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'PUBLIC_IMAGE_BASE_URL']) report(!placeholder(backend[name]), name, /PASSWORD|SESSION/.test(name) ? 'run npm run password inside backend; save the generated values' : 'see SETUP.md for the Cloudflare dashboard location');
for (const name of ['ADMIN_PASSWORD_SALT', 'ADMIN_PASSWORD_HASH']) {
  if (!placeholder(backend[name])) report(Buffer.from(backend[name], 'base64').length === 32, `${name} format`, 'expected a base64-encoded 32-byte value from the password script');
}
if (!placeholder(backend.SESSION_SECRET)) report(backend.SESSION_SECRET.length >= 32, 'SESSION_SECRET length', 'generate at least 32 random characters with the password script');
report(backend.APP_ORIGIN === 'http://localhost:5173', 'APP_ORIGIN for local development', 'set APP_ORIGIN="http://localhost:5173" in backend/.dev.vars; use localhost, not 127.0.0.1, in the browser');
report(!placeholder(frontend.VITE_PHOTO_MANIFEST_URL), 'VITE_PHOTO_MANIFEST_URL', 'create .env.local with the public bucket URL followed by /data/photos.json');
if (!placeholder(frontend.VITE_PHOTO_MANIFEST_URL) && !placeholder(backend.PUBLIC_IMAGE_BASE_URL)) report(frontend.VITE_PHOTO_MANIFEST_URL === `${backend.PUBLIC_IMAGE_BASE_URL.replace(/\/$/, '')}/data/photos.json`, 'Matching frontend/backend image domains', 'point both variables to the same public bucket');
const bindings = config.split('[[r2_buckets]]').slice(1);
report(bindings.length >= 2 && bindings.every(block => /^\s*remote\s*=\s*true\s*$/m.test(block.split(/\n\[/)[0])), 'Remote R2 bindings for real browser uploads', 'set remote = true in BOTH [[r2_buckets]] sections; run npx wrangler login in backend');
console.log(`\n${issues ? `${issues} item(s) need attention.` : 'Local configuration checks passed.'} This checks files and installed packages, not live credentials. Use the studio connection light for live read-only checks; publish a test photo to verify writes and PUT CORS.`);
