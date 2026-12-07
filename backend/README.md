# Portfolio backend

Standalone Cloudflare Worker implementing the root README's admin API. The frontend and its build configuration are owned separately. No database is required; private operational records and originals live in R2, and the public catalog is `data/photos.json` in the public bucket.

## Local setup

Requires Node 22.18+ (Node 24+ recommended) and a Cloudflare account with R2. From this directory:

```sh
npm install
cp .dev.vars.example .dev.vars
npm run password
npm run check
npm test
npm run dev
```

Enter the desired password at the setup prompt and copy the generated salt, hash, and session secret into `.dev.vars`. To use the root README's temporary password, enter it at this prompt; no default credential is embedded in the application. Use a new password before public deployment. The setup prompt is visible in your terminal. Never commit `.dev.vars` or generated secrets.

In `wrangler.toml`, set your account ID, bucket names, frontend origin, and public image domain. Create the two buckets:

```sh
npx wrangler r2 bucket create portfolio-originals
npx wrangler r2 bucket create portfolio-public
```

Create an R2 S3 API token scoped to object reads/writes on **portfolio-originals only**. Set its access key ID and secret in local variables and production secrets. The Worker uses bindings for public bucket writes. Keep the originals bucket private; connect only the public bucket to your image custom domain.

Wrangler's default local R2 emulator cannot receive S3 presigned uploads. Full upload testing requires real development R2 buckets and remote bindings (`remote = true` on both bindings), or a deployed development Worker. Use separate development bucket names and matching S3 credentials. The unit tests use an in-memory R2 adapter.

For local frontend development, proxy `/api` from Vite to `http://localhost:8787`, use `APP_ORIGIN=http://localhost:5173`, and call relative API paths. Cookies are always Secure: use localhost or HTTPS. Production must serve frontend and API on the same origin, routing `/api/admin/*` to this Worker. `/admin` page routing belongs to the frontend.

## Frontend contract

All requests use `credentials: 'include'`. Mutating requests require the browser's `Origin` header to match `APP_ORIGIN` exactly, and JSON bodies use `Content-Type: application/json`. Production login requires HTTPS. Responses have `Cache-Control: no-store`. Errors use `{ "error": { "message": "..." } }`; expired/missing sessions return 401, validation 400, rate limiting 429, concurrent update exhaustion 409. Show the login screen after a 401.

| Method | Path | Request | Success response |
| --- | --- | --- | --- |
| POST | `/api/admin/login` | `{password}` | `{authenticated:true, expiresAt}` + cookie |
| POST | `/api/admin/logout` | No body | 204; revokes server session and clears cookie |
| GET | `/api/admin/session` | None | `{authenticated:true}` |
| POST | `/api/admin/upload-url` | `{metadata, files}` below | 201 `{id, expiresAt, urlExpiresIn, uploads}` |
| POST | `/api/admin/confirm-upload` | `{id}` | `{photo}` |
| GET | `/api/admin/photos?q=...&category=...` | Optional title substring and exact category | `{version:1, updatedAt, photos}` |
| PATCH | `/api/admin/photos/:id` | Any subset of title, description, category, date, linkUrl, featured | `{photo}` |
| DELETE | `/api/admin/photos/:id` | No body | 204; repeat deletion is safe |
| GET | `/api/admin/stats` | None | `{totalPhotos,totalStorageBytes,categoryCount,categories,pendingUploads,failedUploads,recentUploads}` |

`metadata` is required in full for authorization:

```json
{
  "title": "Saigon at Night",
  "description": "Street photography",
  "category": "Street Photography",
  "date": "2026-11-20",
  "linkUrl": null,
  "width": 4000,
  "height": 2667,
  "featured": false
}
```

`width` and `height` are the orientation-corrected original dimensions. Maximum 30,000 per axis and 150 megapixels. Categories are nonempty free-text values, derived from photo metadata; there is no separate category database. `linkUrl` is null or HTTPS. Dimensions and image URLs cannot be changed through PATCH; upload a new photo to replace an image.

```json
{
  "metadata": { "title": "Saigon", "description": "", "category": "Street", "date": "2026-11-20", "linkUrl": null, "width": 4000, "height": 2667, "featured": false },
  "files": {
    "original": { "size": 12345678, "contentType": "image/jpeg" },
    "thumb": { "size": 12345, "contentType": "image/webp" },
    "medium": { "size": 123456, "contentType": "image/webp" },
    "large": { "size": 1234567, "contentType": "image/webp" }
  }
}
```

Upload sequence:

1. Generate static, metadata-free WebP derivatives in a browser Web Worker. Use widths `min(480, originalWidth)`, `min(1200, originalWidth)`, and `min(2400, originalWidth)` with rounded proportional heights. Suggested qualities: 80, 85, 90. No upscaling. Originals may be JPEG, PNG or WebP; derivatives must be WebP.
2. Request authorization. The server assigns an unpredictable ID and write-once object paths. Returned `uploads` contains `{variant,url,method:'PUT',headers,size}` for each file.
3. PUT each corresponding Blob directly to its returned URL using the returned headers exactly. **Do not include cookies on R2 PUT requests.** Use XHR for upload progress. Upload 3–5 photos concurrently; each authorization describes one photo.
4. After all four uploads succeed, POST `{id}` to confirm. The backend checks sizes, content signatures, original header dimensions, derivative structure and dimensions, and absence of EXIF/XMP/animation. It publishes derivatives and conditionally updates the static manifest. Header validation does not fully decode the original image's pixel data.
5. Confirmation is idempotent while the photo remains published. Retry transient failures. URLs expire after 15 minutes; confirmation tickets expire after one hour. A repeated PUT may return 412 because the object already exists; confirmation verifies completeness. To restart an expired or incorrect upload, request a new authorization. Cancel pending browser requests with AbortController/XHR abort; unpublished staging objects expire through lifecycle rules.

Limits: original 50 MiB; thumb 2 MiB; medium 8 MiB; large 20 MiB. JPEG dimension headers must occur within the first 1 MiB. Animated images are not supported for public derivatives. Original bytes remain private. Failed-upload stats mean expired, unconfirmed authorizations that have not yet been cleaned up; they are not a permanent audit log. Storage stats include private staging and operational records. Recent uploads use original object upload times.

The public gallery downloads `https://YOUR_IMAGE_DOMAIN/data/photos.json` directly. It must not use the authenticated photo listing endpoint. An absent manifest behaves as an empty catalog for admin operations; the first successful upload creates it. To initialize the public catalog before any uploads, upload this JSON as `data/photos.json` with content type `application/json` and cache control `public, max-age=30, must-revalidate`:

```json
{"version":1,"updatedAt":"2026-12-07T00:00:00Z","photos":[]}
```

## R2 CORS and retention

Apply `r2-cors.example.json` to the private bucket, replacing origins first:

```sh
npx wrangler r2 bucket cors set portfolio-originals --file r2-cors.example.json
```

Allow GET from the frontend origin on the public bucket for cross-origin manifest fetching. Configure lifecycle deletion in the **private** bucket: `_staging/` and `_uploads/` after 2 days, `_sessions/` and `_limits/` after 2 days. Do not expire the original photo directories or `_deleted/` tombstones. Unconfirmed originals are retained privately; remove abandoned originals periodically by comparing IDs with the manifest and live upload tickets. Tombstones prevent delayed confirmations from restoring deleted photos. Deletion removes public derivatives, original, staging files and ticket; retry the same DELETE if storage cleanup fails. CDN copies can remain until their cache TTL expires; use Cloudflare cache purge for immediate removal.

Manifest publication uses R2 ETag compare-and-swap with bounded retries so concurrent admins do not overwrite each other's edits. No process-local lock is used. A crash during publication can leave unreferenced public derivatives; reconcile storage against the manifest periodically. Only validated derivatives are copied into the public bucket.

## Production deployment

Store each of these using `npx wrangler secret put NAME`: `ADMIN_PASSWORD_SALT`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`. Do not put them under `[vars]` or in the frontend's Vite environment. Rotating `SESSION_SECRET` revokes all sessions; changing only the password hash does not revoke existing sessions.

Run `npm run check`, `npm test`, and `npx wrangler deploy --dry-run` before `npm run deploy`. Attach the same-origin Worker route after deployment. PBKDF2 uses 600,000 SHA-256 iterations and requires a paid Workers CPU allowance (configured for 30 seconds). Login limits are persisted in private R2: ten attempts per IP per 15 minutes, with enforced backoff after repeated attempts. All attempts count, including successful ones.

Production Workers can reject native PBKDF2 above 100,000 iterations ([Cloudflare runtime issue](https://github.com/cloudflare/workerd/issues/1346)). Authentication first tries Web Crypto and falls back on `NotSupportedError` to `@noble/hashes` PBKDF2-HMAC-SHA256 at the same 600,000 iterations. This preserves compatibility with setup-generated hashes. Verify an actual production login before launch; local Node tests cannot prove runtime parity. The dependency-backed fallback and S3 presigning still need installed-dependency and deployed integration verification.

Frontend deployment and its GitHub Actions workflow remain separate until the frontend build exists. No Cloudflare resources or secrets are provisioned by creating these source files.

The repository's `Backend` GitHub Actions workflow checks types, tests, and dry-run bundling on backend changes using the committed lockfile and `npm ci`. To enable deployment on pushes to `main`, set the repository variable `CLOUDFLARE_DEPLOY_ENABLED` to `true` and repository secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. Deployment uses the `production` environment. Configure buckets, production origins/domains, and Worker secrets before enabling deployment. To validate an exported catalog locally, run `node scripts/validate-manifest.mjs path/to/photos.json`.
