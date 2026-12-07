import { AwsClient } from 'aws4fetch';
import type { Env } from './types.ts';
type Check = { name: string; ok: boolean; detail: string };
const configured = (value?: string) => !!value && !/example\.com|replace-with|bucket-scoped|generate-with|random-secret/i.test(value);
export async function connection(env: Env, request: Request, probe?: () => Promise<Response>) {
  const checks: Check[] = [];
  const results = await Promise.allSettled([
    Promise.resolve().then(() => env.ORIGINALS.list({ limit: 1 })), Promise.resolve().then(() => env.PUBLIC.list({ limit: 1 }))
  ]);
  results.forEach((result, i) => checks.push({ name: i ? 'Public bucket binding' : 'Private bucket binding', ok: result.status === 'fulfilled', detail: result.status === 'fulfilled' ? 'Bucket read succeeded.' : 'Bucket read failed. Check the binding name, bucket and Wrangler login.' }));
  const missing = ['R2_ACCOUNT_ID', 'ORIGINALS_BUCKET_NAME', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY'].filter(key => !configured(env[key as keyof Env] as string));
  if (missing.length) checks.push({ name: 'Cloudflare R2 credentials', ok: false, detail: `Set ${missing.join(', ')} in backend configuration.` });
  else {
    try {
      const signer = new AwsClient({ accessKeyId: env.R2_ACCESS_KEY_ID, secretAccessKey: env.R2_SECRET_ACCESS_KEY, service: 's3', region: 'auto', retries: 0 });
      const url = `https://${env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com/${encodeURIComponent(env.ORIGINALS_BUCKET_NAME)}?list-type=2&max-keys=1`;
      const response = await (probe ? probe() : signer.fetch(url, { method: 'GET', signal: AbortSignal.timeout(6000) }));
      checks.push({ name: 'Cloudflare R2 credentials', ok: response.ok, detail: response.ok ? 'Signed request to the real private R2 bucket succeeded.' : `R2 returned HTTP ${response.status}. Check the account, bucket and token permissions.` });
      await response.body?.cancel();
    } catch { checks.push({ name: 'Cloudflare R2 credentials', ok: false, detail: 'Could not reach R2 within the connection check. Check network access and S3 credentials.' }); }
  }
  const imageUrlValid = configured(env.PUBLIC_IMAGE_BASE_URL) && (() => { try { return new URL(env.PUBLIC_IMAGE_BASE_URL).protocol === 'https:'; } catch { return false; } })();
  checks.push({ name: 'Public image domain', ok: imageUrlValid, detail: imageUrlValid ? 'HTTPS image domain is configured; browser access is checked separately.' : 'Replace PUBLIC_IMAGE_BASE_URL with the public bucket HTTPS domain.' });
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(request.url).hostname);
  return { ok: checks.every(c => c.ok), local, checkedAt: new Date().toISOString(), manifestUrl: imageUrlValid ? `${env.PUBLIC_IMAGE_BASE_URL.replace(/\/$/, '')}/data/photos.json` : null, checks };
}
