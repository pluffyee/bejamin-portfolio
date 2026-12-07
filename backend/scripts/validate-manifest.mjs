import { readFile } from 'node:fs/promises';
import { validateManifest } from '../src/catalog.ts';
const path = process.argv[2];
if (!path) throw new Error('Usage: node scripts/validate-manifest.mjs path/to/photos.json');
const manifest = validateManifest(JSON.parse(await readFile(path, 'utf8')));
console.log(`Valid manifest: ${manifest.photos.length} photos`);
