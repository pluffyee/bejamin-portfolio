# Finish connecting the portfolio

Run `npm run doctor` from the repository root any time. It checks installed dependencies and local configuration without printing passwords, hashes, tokens or key values. It does not contact Cloudflare or prove that credentials work.

## What the current workspace is missing

At the time of inspection:

- Backend dependencies are installed, including Wrangler and TypeScript.
- Frontend dependencies are missing. Run `npm install` in the repository root (not inside backend).
- `backend/.dev.vars` already contains password salt, password hash and session secret values. The doctor checks their basic format; use a real login to verify them.
- `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY` still contain placeholders.
- `PUBLIC_IMAGE_BASE_URL` still points to `img.example.com`.
- The root `.env.local` file is missing, so the gallery has no manifest URL.
- Both bucket bindings currently use local emulation. Direct browser uploads use real R2; set `remote = true` on both bindings before testing that workflow.
- The account ID and bucket names are present in `backend/wrangler.toml`; their existence/permissions still need live verification. Production `APP_ORIGIN` and image-domain values there are still examples; local values in `.dev.vars` override those.

## Where to get the values

| Setting | Where to find or generate it | Where to save it |
| --- | --- | --- |
| `R2_ACCOUNT_ID` | Cloudflare Dashboard → R2 Object Storage → account details / S3 API endpoint. Use the ID before `.r2.cloudflarestorage.com`. | `backend/wrangler.toml` `[vars]` (already present; verify account) |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 → Manage API Tokens → Create Account/User API Token → **Object Read & Write** → restrict to `portfolio-originals`. Copy **Access Key ID** and **Secret Access Key**, not the general Cloudflare API token. Secret is shown once; create a new token if lost. | `backend/.dev.vars` locally; Worker secrets in production |
| Private/public bucket names | R2 → create or open `portfolio-originals` and `portfolio-public`. Keep originals private. | Both `[[r2_buckets]]` entries in `backend/wrangler.toml`; `ORIGINALS_BUCKET_NAME` must match the private bucket |
| `PUBLIC_IMAGE_BASE_URL` | Public bucket → Settings → Custom Domains → connect your image domain. For initial testing only, enable the public development URL and copy its `https://pub-….r2.dev` address. Do not use the S3 API endpoint as the image URL. | `backend/.dev.vars`; update `[vars]` before production deployment |
| `VITE_PHOTO_MANIFEST_URL` | The same public image base URL plus `/data/photos.json`. | Root `.env.local` (create from `.env.example`); Pages build environment for production |
| `APP_ORIGIN` | Your browser's frontend origin. Local development uses `http://localhost:5173`; production uses the exact HTTPS portfolio domain, no trailing slash. | `backend/.dev.vars` locally; `[vars]` in production |
| `ADMIN_PASSWORD_SALT`, `ADMIN_PASSWORD_HASH`, `SESSION_SECRET` | Already set locally. To replace them, run `npm run password` inside backend and enter your chosen password. | `backend/.dev.vars`; Worker secrets for production. Never put these in frontend variables. |

Official instructions: [R2 S3 credentials](https://developers.cloudflare.com/r2/get-started/s3/), [R2 API tokens](https://developers.cloudflare.com/r2/api/tokens/), [public buckets and custom domains](https://developers.cloudflare.com/r2/buckets/public-buckets/).

## Connect local development to real buckets

Add `remote = true` to each existing bucket block in `backend/wrangler.toml` (preserve the other settings):

```toml
[[r2_buckets]]
binding = "ORIGINALS"
bucket_name = "portfolio-originals"
remote = true

[[r2_buckets]]
binding = "PUBLIC"
bucket_name = "portfolio-public"
remote = true
```

This allows development requests to access the real buckets. Prefer separate development buckets if you already have production photographs. Do not configure only one binding as remote; publication must use the same real storage as the signed browser uploads.

From `backend/`, authenticate Wrangler:

```sh
npx wrangler login
npx wrangler r2 bucket list
```

Verify both buckets exist in the selected account. Wrangler login and the R2 S3 keys are separate credentials: Wrangler handles bucket bindings; the keys sign direct browser uploads.

Configure private-bucket CORS from `backend/r2-cors.example.json` (it already includes `http://localhost:5173`) and apply it from backend:

```sh
npx wrangler r2 bucket cors set portfolio-originals --file r2-cors.example.json
```

To inspect the real browser upload preflight, run `node scripts/check-upload-cors.mjs` from backend. It uses your configured origin and private bucket, sends no image data, and prints no credentials. A passing result shows HTTP 204, your allowed origin, PUT and both required headers. To add a missing rule while preserving existing rules, run `node scripts/configure-upload-cors.mjs --apply`; this uses your existing Wrangler login or `CLOUDFLARE_API_TOKEN` with R2 administrative permissions. Without `--apply`, it only reads the policy. The configuration helper does not refresh expired Wrangler sessions; use `npx wrangler login` if authentication fails.

For the public bucket, allow GET from `http://localhost:5173` and your production frontend origin so browsers can fetch the manifest. In Dashboard → public bucket → Settings → CORS policy, use Cloudflare's CORS editor. Public access must also be enabled via a custom domain or development URL.

Create `.env.local` in the repository root:

```dotenv
VITE_PHOTO_MANIFEST_URL=https://YOUR_PUBLIC_BUCKET_DOMAIN/data/photos.json
```

In `backend/.dev.vars`, replace the image domain and key placeholders while keeping the generated authentication values. Restart both dev servers after changing environment variables.

## Start and verify

Terminal 1, repository root:

```sh
npm install
npm run doctor
npm run dev
```

Terminal 2:

```sh
cd backend
npm run dev
```

Open `http://localhost:5173/admin`, sign in, and click the connection indicator in the top bar. It refreshes once per minute while the tab is visible and has a **Check again** button.

- **Green, Cloudflare connected:** checks passed on a non-local backend.
- **Amber, Cloudflare reachable · local dev:** checks passed, but you are developing locally. Confirm both `remote = true` settings; the browser cannot independently inspect Wrangler's binding mode.
- **Amber, Connection needs setup:** expand it for the failed check and the next action.
- **Gray, Checking connection:** verification is in progress.

Checks include the admin API/session, private/public bucket binding reads, a signed read request to the real R2 bucket, configured image domain, matching frontend/backend domains, and a browser fetch of the public manifest (including GET CORS). The authenticated status endpoint never returns S3 credentials or private object listings. These are read-only checks; they do not prove write permission or PUT CORS.

If `photos.json` does not exist yet, upload one photograph through the CMS. Confirmation creates the public manifest. A missing manifest alone should not prevent the first upload. Alternatively initialize it as described in `backend/README.md`.

After the first upload, verify: progress reaches Published; the library contains the photograph; the connection check can read the manifest; the public gallery shows the photo after refresh. Allow the manifest's 30-second cache window. This is the final check for R2 writes and browser PUT CORS.

Before deployment run `npm run check`, `npm test`, and `npm run build` in the root, and `npm run check` and `npm test` in backend. Store the five backend secrets using `wrangler secret put` as documented in `backend/README.md`, update production origins/domains, and route `/api/admin/*` on the frontend domain to the Worker. Local `.dev.vars` does not configure deployed secrets.
