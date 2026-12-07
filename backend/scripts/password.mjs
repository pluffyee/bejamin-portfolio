import { pbkdf2Sync, randomBytes } from 'node:crypto';
import { createInterface } from 'node:readline/promises';
// Read from stdin, never from command arguments or a committed default password.
const input = createInterface({ input: process.stdin, output: process.stdout });
const password = await input.question('Password (input is visible; use a private terminal): ');
input.close();
if (!password || password.length > 256) throw new Error('Use 1–256 characters');
const salt = randomBytes(32);
console.log(`ADMIN_PASSWORD_SALT=${salt.toString('base64')}`);
console.log(`ADMIN_PASSWORD_HASH=${pbkdf2Sync(password, salt, 600000, 32, 'sha256').toString('base64')}`);
console.log(`SESSION_SECRET=${randomBytes(48).toString('base64url')}`);
