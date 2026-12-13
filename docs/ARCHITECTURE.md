# Architecture

Last verified: 2026-12-13 (`Verified from source code`)

## Summary

ThumbFeed is one Next.js 15 app. The same process serves the React UI and the HTTP API. Persistence is a JSON file store in `data/`, with an optional Cloudflare R2 mirror. Firebase provides identity. The app has no separate backend service and no SQL database.

## Runtime diagram

```mermaid
flowchart TB
  subgraph Browser
    UI[React client components]
    RQ[React Query cache]
    LS[localStorage]
    IDB[IndexedDB]
  end
  subgraph NextServer[Next.js server, Node runtime]
    RH[Route handlers in src/app/api]
    SVC[Services in src/lib: galleryService, boardsService, r2, mcpStore, pinterestStore]
    FS[(data/ JSON files)]
    MEM[In-memory caches]
  end
  R2[(Cloudflare R2 bucket)]
  FB[Firebase Auth]
  Firestore[(Firestore)]
  Pin[Pinterest API v5]
  YT[YouTube pages and oEmbed]

  UI --> RQ
  RQ -->|fetch /api/*| RH
  UI --> LS
  UI --> IDB
  UI -->|Google popup| FB
  UI -->|legacy board sync| Firestore
  RH --> SVC
  SVC --> FS
  SVC --> MEM
  SVC <-->|JSON mirror and images| R2
  SVC -->|OAuth and reads| Pin
  SVC -->|scrape and oEmbed| YT
  RH -->|verify ID token| FB
```

## Frontend

- App Router. Root layout: `src/app/layout.tsx`. It sets the Urbanist font, adds the `dark` class to `<html>`, and wraps children in `AuthProvider`, `QueryProvider`, and `AppearanceProvider`.
- Main page `src/app/page.tsx` is a client component. It owns the shell state: sidebar, filters, modal, toast, board selection, Pinterest tab.
- Heavy parts are lazy-loaded with `next/dynamic`, for example `MoodboardDrawer`, `AddModal`, `ThumbnailModal`, `PinterestWorkspace`.
- The gallery is a virtualized masonry grid: `src/components/VirtualizedGalleryGrid.tsx`.
- Styling: Tailwind CSS plus CSS custom properties in `src/app/globals.css`. No CSS-in-JS library. `framer-motion` and `motion` are used for limited animation.

## Backend

- Route handlers live in `src/app/api/**/route.ts`. They are thin: rate limit, auth, zod parse, service call, JSON response.
- Services in `src/lib` own the logic and the file IO. Key ones: `galleryService.ts`, `boardsService.ts`, `categoriesService.ts`, `r2.ts`, `r2Sync.ts`, `mcpStore.ts`, `mcpOAuthStore.ts`, `pinterestStore.ts`, `extractorsService.ts`, `thumbnailUploadService.ts`.
- Runtime is `nodejs` where `fs` or `sharp` is used (`export const runtime = 'nodejs'`).
- Media serving: `src/app/api/media/[...key]/route.ts` streams from R2, checks the key allowlist, and optionally resizes or converts with `sharp`.

## Rendering strategy

- Server components for static pages (`about`, `privacy`, `terms`, guides).
- Client components for the gallery app, admin page, OAuth consent page, and settings.
- `next.config.mjs` sets `output: 'standalone'`, `poweredByHeader: false`, and image remote patterns for YouTube, Pinterest, R2, and Google avatars. It also switches `distDir` to `.next-dev` in development so dev and production caches do not clash.

## Routing

| Route | File | Type |
| --- | --- | --- |
| `/` | `src/app/page.tsx` | Client app shell |
| `/admin` | `src/app/admin/page.tsx` | Client, admin only |
| `/about`, `/privacy`, `/terms` | `src/app/*/page.tsx` | Static |
| `/extension-guide`, `/pinterest-guide` | `src/app/*/page.tsx` | Static, capped icon grid |
| `/oauth/authorize` | `src/app/oauth/authorize/page.tsx` | Client consent screen |
| `/api/*` | `src/app/api/**/route.ts` | HTTP API |
| `/.well-known/*` | `src/app/.well-known/**` | MCP and OAuth discovery |
| `/api/mcp` | `src/app/api/mcp/route.ts` | MCP transport (POST, GET, DELETE, OPTIONS, HEAD) |

Page detail: [PAGES_AND_NAVIGATION.md](PAGES_AND_NAVIGATION.md).

## Data communication

- Client to server: `fetch` with `Authorization: Bearer <Firebase ID token>` and `Content-Type: application/json`. React Query wraps gallery, facets, and board item calls.
- Server to files: synchronous reads on the first access, then a 60 second in-memory cache. Writes invalidate the cache immediately (`invalidateGalleryCache`).
- Server to R2: S3 client (`@aws-sdk/client-s3`) with `PutObject`, `GetObject`, `DeleteObject`, `ListObjectsV2`. JSON documents are mirrored under `_app_data/`.
- Server to Pinterest: REST calls with an access token, encrypted at rest in `data/pinterest/credentials.json`.

## State management

No Redux, no Zustand. State is split into:

- Auth: React context in `src/lib/authContext.tsx`.
- Appearance: React context in `src/lib/appearanceContext.tsx`, persisted to `localStorage` (with a one-time move of the background image to IndexedDB).
- Server cache: React Query in `src/lib/QueryProvider.tsx`, queries in `src/lib/useGallery.ts` and `src/lib/usePinterest.ts`.
- Page state: `useState` in `src/app/page.tsx`.
- Browser persistence: keys listed in [STATE_MANAGEMENT.md](STATE_MANAGEMENT.md).

## Background processes and scheduled tasks

There is no job queue and no cron in the repo. Time-based behavior:

- Pinterest auto sync is checked from the client loop in `src/lib/usePinterest.ts`, which calls `POST /api/pinterest/sync` in plan/step/complete modes when the interval passed.
- Rate limit store flushes to disk on a 1.5 second debounce (`src/lib/rateLimit.ts`).
- MCP last-used timestamps flush on a 15 second timer (`src/lib/mcpStore.ts`).
- Pinterest usage counters flush to R2 at most once per minute (`src/lib/pinterestStore.ts`).
- In-memory caches expire on TTL (gallery 60s, MCP stores 10s, Pinterest session 1h).

## Architectural patterns

- Layering: route handler -> service -> file store or external API.
- Fail-soft storage: missing or broken JSON returns an empty value, with a console warning.
- Validate at the edge: zod schemas per route. Types in `src/lib/types.ts`.
- Default deny in `firestore.rules`.
- Feature flags are settings, not compile flags: MCP `enabled`, `oauthEnabled`, Pinterest `autoSyncEnabled`.

## Technical constraints

- File store means one writer process. Multiple replicas can lose updates.
- API routes that use `fs` cannot run on an edge runtime.
- The client bundles Firebase Auth, React Query, framer-motion, and lucide-react. Keep additions small.
- `data/` must survive restarts in production.

## Important decisions

See [DECISIONS.md](DECISIONS.md) for the reasons recorded from code and history. The main ones: file store instead of a database, R2 instead of Supabase, Firebase Auth with an email allowlist, and MCP built in the same app.
