# Portfolio and studio UI

The root application is React + TypeScript + Vite. The existing Cloudflare Worker stays in `backend/`.

## Run locally

```sh
npm install
```

Copy `.env.example` to `.env.local` and set `VITE_PHOTO_MANIFEST_URL` to the public bucket's `data/photos.json` URL. This is public configuration; never put passwords or R2 credentials in any `VITE_` variable.

Start the backend in a second terminal:

```sh
cd backend
npm run dev
```

Set `APP_ORIGIN="http://localhost:5173"` in `backend/.dev.vars` and configure its password and storage secrets as described in `backend/README.md`.

Start the frontend from the repository root:

```sh
npm run dev
```

Open `http://localhost:5173` for the public portfolio and `http://localhost:5173/admin` for the CMS. Vite forwards `/api` to port 8787. Keep the frontend port at 5173 to match the allowed Origin. Configure the backend's real development R2 bindings for direct upload testing: local R2 emulation does not receive S3 presigned PUTs.

## What is included

- Centered photograph viewer with Previous/Next buttons, left/right keyboard navigation, responsive image sources, photo captions, and loading/error/empty states. It reads the static R2 manifest directly. There are no sample photos pretending to be your collection.
- Password login with server-checked sessions and sign-out. Session expiry returns you to login. Credentials remain in HTTP-only cookies.
- Overview with totals, storage usage, categories, pending uploads and recently uploaded photographs.
- Photo library with title search, category filtering, edit dialog, featured flags, external links, copy direct URL, and confirmed deletion.
- Multiple-file selection and drag-and-drop. Editable metadata and local previews are shown before publishing. The file modification date is used as an editable starting date, not claimed to be the EXIF capture date.
- Browser-worker WebP generation at 480/1200/2400 pixels, avoiding upscaling and stripping metadata via canvas encoding. Originals remain unchanged and private. Requires a current browser supporting Worker, createImageBitmap, OffscreenCanvas and WebP encoding.
- Three photographs upload concurrently, with per-photo progress, automatic transient failure retries, explicit retry, cancellation and queue cleanup. Pending work warns before navigation. Confirmation is retried before reuploading to recover from a lost publication response. Metadata is locked after authorization; remove and re-add a failed upload to change its authorized metadata.

Configure R2 private-bucket CORS for PUT, `Content-Type`, and `If-None-Match`, with your frontend origin allowed. Allow GET from the frontend origin on the public bucket so the manifest can be fetched. Use the backend's CORS example and setup instructions. Upload cancellation cannot undo a confirmation that the server has already completed; refresh the library to check its state. The queue is held in memory and is not restored after a page reload. Navigating away from the upload screen stops active uploads.

The public manifest can be cached for up to 30 seconds after publication. Refresh the gallery after that interval to see a new photograph. An unset manifest URL shows the honest empty-collection state.

## Verify and deploy

```sh
npm run check
npm test
npm run build
```

For Cloudflare Workers Builds, use the repository root, build command `npm run build`, and deploy command `npx wrangler deploy`. The root `wrangler.toml` deploys `dist/` as static assets and enables the single-page application fallback for direct `/admin` and `/admin/...` navigation. Set `VITE_PHOTO_MANIFEST_URL` in the build environment. Do not add a catch-all rewrite to `index.html` in `_redirects`; use the configured fallback instead.

Cloudflare Pages is also supported: deploy the root `dist/` output with build command `npm run build`. Pages supplies its own single-page application fallback when there is no top-level `404.html`, so an `_redirects` rewrite is unnecessary.

For either host, route `/api/admin/*` on the same production custom domain to the existing backend Worker, and set its `APP_ORIGIN` to that exact HTTPS domain. The root configuration deploys the frontend; deploy the backend separately using `backend/wrangler.toml` and its configured secrets. Bucket contents remain in R2 and do not require a frontend rebuild.

Frontend tests exercise upload authorization requests, signed-header PUTs, write-once retries, cancellation, error handling, and worker resizing using browser API adapters. They do not replace a real-browser upload against configured R2. The initial implementation environment blocks npm registry access, so dependency installation, full frontend type checking/building, and browser visual testing need to be run after installation on your machine.
