# Photography Portfolio — System Design

## 1. Project Overview

Build a personal photography portfolio with:

- A public photography gallery.
- A password-protected `/admin` dashboard.
- Browser-based photo uploads.
- Photo editing and deletion.
- Direct image URLs for every photograph.
- A static JSON photo manifest.
- Cloudflare R2 image storage.
- No database required initially.
- No authentication requirement for the public gallery.

The system should prioritize low cost, high-quality image delivery, fast loading, and scalability.

---

## 2. Technology Stack

| Component | Technology | Purpose |
|---|---|---|
| Frontend | React + TypeScript | Public website and admin dashboard |
| Build tool | Vite | Frontend development |
| Hosting | Cloudflare Pages | Static website hosting |
| Backend | Cloudflare Pages Functions / Worker | Admin operations |
| Password security | PBKDF2 + Web Crypto API | Password hashing and verification |
| Session management | Signed HTTP-only cookie | Admin authentication |
| Image storage | Cloudflare R2 | Original and optimized photographs |
| Image processing | Browser Web Workers + Sharp where appropriate | Image variants |
| Photo catalog | Static JSON in R2 | Photo metadata and URLs |
| Image delivery | Cloudflare CDN / custom domain | Direct image delivery |
| Deployment | GitHub Actions | Automated deployment |

---

## 3. System Architecture

### 3.1 Public website

```text
VISITOR
   |
   v
CLOUDFLARE PAGES
   |
   v
REACT APPLICATION
   |
   v
Download photos.json
   |
   v
CLOUDFLARE R2
   |
   v
DIRECT IMAGE CDN URLS
   |
   v
DISPLAY PHOTOGRAPHS
```

Public visitors do not need authentication.

The browser downloads the static JSON manifest and requests photographs directly from their CDN URLs.

### 3.2 Admin dashboard

```text
ADMINISTRATOR
      |
      v
    /admin
      |
      v
 PASSWORD LOGIN
      |
      v
CLOUDFLARE WORKER
      |
      v
VERIFY PASSWORD HASH
      |
      v
CREATE SECURE SESSION
      |
      v
ADMIN DASHBOARD
      |
      v
UPLOAD / EDIT / DELETE
      |
      v
CLOUDFLARE R2
      |
      v
UPDATE photos.json
```

Only the administration interface and administrative API require authentication.

---

## 4. Password Authentication

### 4.1 Initial password

The initial administrator password is:

```text
bejamin
```

This is a temporary initial password and should be changed before deploying the website publicly.

### 4.2 Password storage

Never store the plaintext password in:

- React components.
- Frontend JavaScript.
- `photos.json`.
- GitHub source code.
- Public environment variables.
- Browser local storage.

Instead, generate a salted password hash on the server.

Recommended algorithm:

**PBKDF2-HMAC-SHA256**

Initial configuration:

| Setting | Value |
|---|---|
| Algorithm | PBKDF2 |
| Hash | SHA-256 |
| Iterations | 600,000 |
| Salt | Cryptographically random |
| Output length | 256 bits |
| Verification | Server-side only |

Generate the salt and hash once during initial setup.

Store the resulting hash and salt in Cloudflare Worker secrets or protected environment configuration.

Do not store the original password.

### 4.3 Login flow

```text
ADMIN VISITS /admin
       |
       v
CHECK SESSION COOKIE
       |
       +------ Valid session ------> ADMIN DASHBOARD
       |
       v
DISPLAY PASSWORD FORM
       |
       v
ADMIN ENTERS PASSWORD
       |
       v
SEND PASSWORD OVER HTTPS
       |
       v
WORKER HASHES INPUT PASSWORD
       |
       v
COMPARE AGAINST STORED HASH
       |
       +------ Incorrect ------> LOGIN ERROR
       |
       v
PASSWORD CORRECT
       |
       v
CREATE SIGNED SESSION COOKIE
       |
       v
ADMIN DASHBOARD
```

### 4.4 Session security

After successful authentication:

- Generate a cryptographically secure session identifier.
- Sign the session using a server-side secret.
- Set the cookie as `HttpOnly`.
- Set the cookie as `Secure`.
- Set `SameSite=Strict`.
- Use a reasonable session expiration, initially 12 hours.
- Validate the session on every admin API request.
- Support logout by invalidating or expiring the session.

Do not use local storage to store authentication tokens.

### 4.5 Login protection

Implement:

- Rate limiting on login attempts.
- Short delays after repeated failed attempts.
- Generic incorrect-password messages.
- No password hash or salt exposure to the browser.
- HTTPS-only login requests.
- Constant-time comparison of password hashes where applicable.

A single password is intentionally simple, but it does not provide individual administrator accounts or audit attribution.

---

## 5. Cloudflare R2 Storage

Use two buckets.

```text
Cloudflare R2
│
├── portfolio-originals/
│   └── 2026/
│       ├── photo-001.jpg
│       └── photo-002.jpg
│
└── portfolio-public/
    ├── data/
    │   └── photos.json
    │
    └── images/
        └── 2026/
            ├── photo-001/
            │   ├── thumb.webp
            │   ├── medium.webp
            │   └── large.webp
            │
            └── photo-002/
                ├── thumb.webp
                ├── medium.webp
                └── large.webp
```

### 5.1 Originals bucket

- Private.
- Stores original photographs.
- Preserves original quality.
- Used for future image processing.
- Never exposes original storage credentials or private object URLs.

### 5.2 Public bucket

- Stores optimized image variants.
- Stores `photos.json`.
- Provides direct public image URLs.
- Contains only approved photographs.

### 5.3 Image variants

| Variant | Target width | Purpose |
|---|---:|---|
| Thumbnail | 480 px | Gallery |
| Medium | 1200 px | Normal viewing |
| Large | 2400 px | Full-screen viewing |

Use WebP as the primary delivery format.

Suggested initial quality:

- Thumbnail: 80.
- Medium: 85.
- Large: 90.

Preserve aspect ratio, avoid upscaling, and strip GPS metadata from public derivatives.

---

## 6. Static Photo Manifest

### 6.1 Location

```text
portfolio-public/data/photos.json
```

Public URL:

```text
https://img.example.com/data/photos.json
```

The frontend downloads this static JSON file directly. It is not an application API.

### 6.2 Example

```json
{
  "version": 1,
  "updatedAt": "2026-12-07T00:00:00Z",
  "photos": [
    {
      "id": "photo-001",
      "title": "Saigon at Night",
      "description": "Street photography in Ho Chi Minh City",
      "category": "Street Photography",
      "date": "2026-11-20",
      "thumbnailUrl": "https://img.example.com/images/2026/photo-001/thumb.webp",
      "mediumUrl": "https://img.example.com/images/2026/photo-001/medium.webp",
      "imageUrl": "https://img.example.com/images/2026/photo-001/large.webp",
      "linkUrl": null,
      "width": 4000,
      "height": 2667,
      "featured": false
    }
  ]
}
```

### 6.3 Manifest requirements

- Unique photograph IDs.
- Valid HTTPS image URLs.
- Valid categories and dates.
- No binary image data in JSON.
- No photographs stored in GitHub.
- Validate JSON before publishing.
- Sort photographs consistently, newest first.

`imageUrl` is the direct photograph URL. `linkUrl` is an optional external destination when a visitor clicks a photograph.

---

## 7. Admin Dashboard

### 7.1 Routes

```text
/admin
/admin/login
/admin/dashboard
/admin/photos
/admin/photos/upload
/admin/photos/:id
/admin/categories
```

Unauthenticated visitors accessing `/admin` should see the password login screen.

After successful login, they can access the dashboard.

### 7.2 Dashboard features

**Overview**

- Total photographs.
- Total storage usage.
- Recent uploads.
- Number of categories.
- Failed uploads.

**Photo management**

- View all photographs.
- Search by title.
- Filter by category.
- Edit metadata.
- Change categories.
- Mark photographs as featured.
- Delete photographs.
- Copy direct image URLs.

**Upload management**

- Drag-and-drop uploads.
- Multiple file selection.
- Upload progress.
- Preview photographs.
- Edit metadata before publishing.
- Retry failed uploads.
- Cancel pending uploads where possible.

---

## 8. Upload Architecture

### 8.1 Upload workflow

```text
ADMIN DASHBOARD
      |
      v
SELECT PHOTOGRAPHS
      |
      v
VALIDATE FILES
      |
      v
GENERATE UNIQUE PHOTO IDS
      |
      v
GENERATE IMAGE VARIANTS
      |
      v
REQUEST UPLOAD AUTHORIZATION
      |
      v
WORKER VALIDATES SESSION
      |
      v
GENERATE PRESIGNED URLS
      |
      v
BROWSER UPLOADS DIRECTLY TO R2
      |
      v
WORKER VERIFIES UPLOAD
      |
      v
UPDATE photos.json
      |
      v
PUBLIC PORTFOLIO UPDATED
```

### 8.2 Direct uploads

Do not proxy large image uploads through the Worker.

Instead:

1. The browser requests upload authorization.
2. The Worker validates the admin session.
3. The Worker generates short-lived presigned URLs.
4. The browser uploads files directly to R2.
5. The Worker verifies the uploaded objects.
6. The Worker updates the manifest.

Permanent R2 credentials must never reach the browser.

### 8.3 Upload requirements

- Support batch uploads.
- Start with concurrency of 3–5 files.
- Validate file type and dimensions.
- Set maximum upload size.
- Retry temporary failures.
- Prevent duplicate IDs.
- Avoid overwriting existing objects.
- Publish only complete photographs.

---

## 9. Worker API

All administrative endpoints require a valid session, except the login endpoint.

| Method | Route | Authentication |
|---|---|---|
| POST | `/api/admin/login` | No session required |
| POST | `/api/admin/logout` | Session required |
| GET | `/api/admin/session` | Session required |
| POST | `/api/admin/upload-url` | Session required |
| POST | `/api/admin/confirm-upload` | Session required |
| GET | `/api/admin/photos` | Session required |
| PATCH | `/api/admin/photos/:id` | Session required |
| DELETE | `/api/admin/photos/:id` | Session required |
| GET | `/api/admin/stats` | Session required |

The login endpoint must be rate-limited.

The public website does not use these endpoints to retrieve photographs.

### 9.1 Manifest update

When an administrator publishes a photograph:

1. Read the current manifest from R2.
2. Validate the existing JSON.
3. Add the new photograph.
4. Sort the collection.
5. Validate the complete manifest.
6. Write the updated JSON to R2.
7. Set the correct content type and cache metadata.

Use ETag-based optimistic concurrency or serialized manifest updates to prevent simultaneous changes from overwriting one another.

---

## 10. Frontend Project Structure

```text
photography-portfolio/
│
├── src/
│   ├── components/
│   │   ├── Gallery/
│   │   ├── PhotoCard/
│   │   ├── Lightbox/
│   │   ├── Navigation/
│   │   └── Admin/
│   │
│   ├── pages/
│   │   ├── Home.tsx
│   │   ├── About.tsx
│   │   └── admin/
│   │       ├── Login.tsx
│   │       ├── Dashboard.tsx
│   │       ├── PhotoManagement.tsx
│   │       ├── UploadPhotos.tsx
│   │       └── EditPhoto.tsx
│   │
│   ├── services/
│   │   ├── photoManifest.ts
│   │   ├── adminApi.ts
│   │   └── imageUpload.ts
│   │
│   ├── hooks/
│   │   ├── usePhotos.ts
│   │   ├── useUpload.ts
│   │   └── useAdminSession.ts
│   │
│   ├── types/
│   ├── utils/
│   ├── App.tsx
│   └── main.tsx
│
├── functions/
│   └── api/
│       └── admin/
│           ├── login.ts
│           ├── logout.ts
│           ├── session.ts
│           ├── upload-url.ts
│           ├── confirm-upload.ts
│           ├── photos.ts
│           └── photos/
│               └── [id].ts
│
├── scripts/
│   └── validate-manifest.ts
│
├── .github/
│   └── workflows/
│       └── deploy.yml
│
├── package.json
├── tsconfig.json
├── vite.config.ts
└── wrangler.toml
```

---

## 11. Performance

### Public gallery

- Use thumbnails for gallery previews.
- Lazy-load images.
- Load large images only when opened.
- Use responsive image sources.
- Define width and height.
- Avoid loading the entire photo collection's full-resolution files.

### Caching

| Resource | Strategy |
|---|---|
| Versioned images | Long-lived immutable cache |
| `photos.json` | Short-lived cache with revalidation |
| Admin API | No-store |
| Frontend HTML | Revalidate |

Use unique, versioned image paths rather than overwriting existing image objects.

---

## 12. Scalability

| Collection size | Approach |
|---|---|
| 100–1,000 photos | One static JSON |
| 1,000–10,000 photos | Static JSON with pagination |
| 10,000–100,000 photos | Split manifests |
| 100,000–1,000,000 photos | Partitioned manifests and virtualized gallery |
| Beyond 1,000,000 photos | Evaluate database-backed catalog |

For large collections, organize manifests by year, category, or album.

Do not introduce a database until actual requirements justify it.

---

## 13. Security

- Hash the administrator password server-side.
- Use a random salt.
- Never expose the hash or password in frontend code.
- Use HTTPS.
- Use secure, HTTP-only, SameSite cookies.
- Validate every admin API session.
- Rate-limit login attempts.
- Protect against CSRF on state-changing admin requests.
- Validate uploaded file contents, not just extensions.
- Limit file sizes and dimensions.
- Keep original photographs private.
- Never expose permanent R2 credentials.
- Restrict upload permissions to required object paths.

Because `/admin` uses a single shared password, anyone who knows the password can manage the portfolio.

---

## 14. Deployment

Use Cloudflare Pages with Git integration.

Deployment workflow:

1. Install dependencies.
2. Run TypeScript checks.
3. Run linting.
4. Validate frontend configuration.
5. Build React.
6. Deploy Pages Functions and frontend.

Uploading photographs does not require a frontend rebuild or redeployment.

The Worker updates the R2 manifest directly.

---

## 15. Implementation Phases

### Phase 1 — Foundation
- Create React + TypeScript + Vite.
- Configure Cloudflare Pages.
- Create R2 buckets.
- Configure public image domain.
- Create initial manifest.

### Phase 2 — Public portfolio
- Build gallery.
- Implement category filtering.
- Implement lightbox.
- Implement lazy loading.
- Implement responsive images.

### Phase 3 — Authentication
- Implement password hashing.
- Configure initial password `bejamin`.
- Store salt and hash securely.
- Implement login and logout.
- Implement signed session cookies.
- Add rate limiting.
- Add CSRF protection.

### Phase 4 — Admin dashboard
- Build `/admin`.
- Build dashboard overview.
- Implement photo management.
- Implement drag-and-drop upload.
- Implement metadata editing.
- Implement deletion.

### Phase 5 — Upload infrastructure
- Implement Worker endpoints.
- Configure R2 access.
- Implement presigned upload URLs.
- Implement direct browser uploads.
- Implement image processing.
- Implement manifest updates.
- Implement retry and error handling.

### Phase 6 — Testing
- Test public gallery.
- Test successful and unsuccessful login.
- Test session expiration.
- Test logout.
- Test unauthorized admin API access.
- Test batch uploads.
- Test failed uploads.
- Test concurrent manifest updates.
- Test image quality and performance.

---

## 16. Final Architectural Decisions

| Component | Decision |
|---|---|
| Public website | React + TypeScript |
| Hosting | Cloudflare Pages |
| Admin route | `/admin` |
| Admin authentication | One shared password |
| Initial password | `bejamin` |
| Password storage | Salted PBKDF2 hash |
| Session | Signed secure HTTP-only cookie |
| Backend | Cloudflare Worker / Pages Functions |
| Image storage | Cloudflare R2 |
| Originals | Private bucket |
| Optimized images | Public bucket |
| Upload mechanism | Direct browser-to-R2 |
| Photo catalog | Static JSON in R2 |
| Image delivery | Direct CDN URLs |
| Database | Not required initially |
| Deployment | GitHub Actions |

**Core principle:** The public portfolio remains completely static, while `/admin` provides a password-protected interface for managing photographs. All image uploads go directly to R2, and the backend only handles authentication, upload authorization, validation, and manifest updates.