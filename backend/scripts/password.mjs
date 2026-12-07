import { createHash, randomBytes } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export function generateCredentials(password = 'bejamin') {
  return {
    password,
    hash: `sha256:${createHash('sha256').update(password).digest('hex')}`,
    sessionSecret: randomBytes(48).toString('base64url')
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { password, hash, sessionSecret } = generateCredentials();
  console.log('Enter this password on /admin:');
  console.log(password);
  console.log('\nStore these two values in backend/.dev.vars and Worker secrets (never frontend variables):');
  console.log(`ADMIN_PASSWORD_HASH=${hash}`);
  console.log(`SESSION_SECRET=${sessionSecret}`);
  console.log('\nThe old PBKDF2 hash and password salt are no longer used. Save the new hash and session secret together.');
}
