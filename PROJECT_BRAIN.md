# PROJECT_BRAIN.md - central project brain

Read this file first. It is the short, accurate model of ThumbFeed. Follow the links for detail. Do not read the whole `docs/` folder for a small task.

Metadata

- Last updated: 2026-12-13
- Last verified: 2026-12-13
- Verified commit: `a2ddd4a` (branch `main`)
- Verification status: Verified from source code (no test run, no live deployment check)

## What the app is

ThumbFeed is a web app for YouTube thumbnail designers and creators. Users save thumbnail examples to a gallery, tag them, filter them, and put them into moodboards. Admins can upload thumbnails, edit metadata, delete items, and connect storage. The app also connects to Pinterest, and it exposes an MCP server so AI tools can read and write the gallery.

Name: ThumbFeed. The repository and some local keys still use the old name "ThumbVault".

Target users:

- Designers and creators who collect thumbnail ideas (normal users).
- The site owner, who curates the gallery (admin).

Core functions:

1. Public masonry gallery of thumbnails with search, niche, style, colour, and sort filters.
2. Thumbnail detail view with zoom, colour copy, download, and source link.
3. Saved boards (moodboards) per signed-in user, with JSON export.
4. Admin tools: add from URL, YouTube, Pinterest, or file upload; edit and delete metadata.
5. Pinterest workspace: read-only sync of the user's Pinterest boards and pins.
6. MCP server (HTTP) with OAuth 2.1 and API keys, so AI agents can use the gallery.
7. Cloudflare R2 storage with JSON data mirroring.

## Current status

- Stage: working app in maintenance and extension. `main` has 30 commits. Latest commit `a2ddd4a` adds MCP support.
- No deployed environment is recorded in the repo. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) (Unverified).
- Known gaps and bugs: [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).

## Technology stack

| Layer | Choice | Version source |
| --- | --- | --- |
| Framework | Next.js App Router, standalone output | `package.json` 15.5.29 |
| UI | React 18.3.1, Tailwind CSS 3.4, framer-motion / motion | `package.json` |
| Language | TypeScript 5 (strict) | `tsconfig.json` |
| Auth | Firebase Google sign-in (client), Firebase ID token check (server) | `src/lib/firebase.ts`, `src/lib/serverAuth.ts` |
| Client data | React Query 5, custom hooks, localStorage, IndexedDB | `src/lib/useGallery.ts`, `src/lib/storage.ts` |
| Server data | JSON files in `data/`, optional Cloudflare R2 mirror | `src/lib/*Service.ts`, `src/lib/r2.ts` |
| MCP | `@modelcontextprotocol/sdk`, 28 tools over one HTTP route | `src/lib/mcpServer.ts`, `src/app/api/mcp/route.ts` |
| Tests | `node:test` files next to source | `src/lib/*.test.ts`, `firestore.rules.test.ts` |

## High-level architecture

```mermaid
flowchart LR
  Browser[Next.js client] -->|fetch JSON| API[src/app/api route handlers]
  Browser -->|ID token| API
  Browser -->|images| Media[/api/media]
  API --> Auth[serverAuth: Firebase token check]
  API --> Store[JSON file store in data/]
  Store <-->|optional mirror| R2[(Cloudflare R2)]
  API --> Pinterest[Pinterest API v5]
  Client -->|read only| Firestore[(Firebase Firestore)]
  MCPClient[AI agent] -->|OAuth 2.1 or API key| MCP[/api/mcp]
  MCP --> Store
```

Full detail: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Main features (short)

| ID | Feature | Status |
| --- | --- | --- |
| F-01 | Public gallery with filters, search, sort, paging | Active |
| F-02 | Thumbnail detail modal | Active |
| F-03 | Boards (moodboards) and JSON export | Active |
| F-04 | Add thumbnails (upload, URL, YouTube, Pinterest) | Active, admin only |
| F-05 | Edit and delete thumbnails | Active, admin only |
| F-06 | Categories management | Active, admin only |
| F-07 | Appearance and glass settings | Active |
| F-08 | Profile and account deletion | Active |
| F-09 | Pinterest workspace and sync | Active |
| F-10 | Cloudflare R2 connection and sync | Active, admin only |
| F-11 | MCP server, API keys, OAuth clients, audit log | Active |
| F-12 | Chrome extension for YouTube thumbnails | Active, standalone |
| F-13 | Static pages: about, privacy, terms, guides | Active |

Full inventory: [docs/FEATURES.md](docs/FEATURES.md).

## Important settings (short)

| Setting | Default | Where |
| --- | --- | --- |
| Gallery columns | 4 (range 2 to 6) | `localStorage` `thumbfeed_columns` |
| Card info on tiles | off | `localStorage` `thumbfeed_show_card_info` |
| Sidebar collapsed | off | `localStorage` `thumbfeed_sidebar_collapsed` |
| Glass style | `liquid` | `localStorage` `thumbfeed_appearance_v3` |
| Performance mode | off | Appearance settings |
| Pinterest sync interval | `24h` | server store per user |
| MCP enabled | on | `data/mcp/settings.json` |
| MCP rate limit | 90 requests per minute | `data/mcp/settings.json` |
| Theme | dark (root has `dark` class) | `src/app/layout.tsx` |

All settings: [docs/SETTINGS.md](docs/SETTINGS.md).

## Data overview

- JSON file store in `data/`: thumbnails, deleted ids, trash, boards, categories, user profile, rate limits, per-user boards/profile, MCP keys/settings/logs/OAuth records, Pinterest credentials and per-user state.
- Cloudflare R2 bucket mirrors app data under `_app_data/...` and stores images.
- Firestore: rules exist for `users`, `collections`, `thumbnails`. The client still uses Firestore in `src/lib/storage.ts` for board sync and legacy poster reads (`Verified from source code`; live rules deployment `Unverified`).

Detail: [docs/DATABASE.md](docs/DATABASE.md), [docs/STORAGE_AND_CACHING.md](docs/STORAGE_AND_CACHING.md).

## Auth overview

- Client: Firebase Google popup sign-in (`src/lib/firebase.ts`). `AuthProvider` exposes `user`, `isAdmin`, `signIn`, `signOut`, `getIdToken`.
- Admin is an email allowlist in `src/lib/authContext.tsx` and `src/lib/serverAuth.ts`.
- Server: `requireUser` / `requireAdmin` verify the Firebase ID token with Google's public keys (`src/lib/serverAuth.ts`). CORS and CSRF checks run in `verifyCsrfAndJson`.
- MCP has its own auth: OAuth 2.1 with PKCE, or API keys hashed at rest.

Detail: [docs/AUTHENTICATION.md](docs/AUTHENTICATION.md).

## External integrations

Firebase (Auth, Firestore), Cloudflare R2 (S3 API), Pinterest API v5, YouTube pages and oEmbed (scraped, no official key), Google Fonts via `next/font`.

Detail: [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md).

## Entry points and key locations

| Path | What it is |
| --- | --- |
| `src/app/layout.tsx` | Root layout, providers, font, `dark` class |
| `src/app/page.tsx` | Main app shell (gallery + Pinterest) |
| `src/app/admin/page.tsx` | Admin upload and curation page |
| `src/app/api/**/route.ts` | All HTTP endpoints |
| `src/lib/galleryService.ts` | Thumbnail data reads and writes |
| `src/lib/storage.ts` | Browser storage and legacy sync |
| `src/lib/mcpServer.ts` | MCP tool definitions |
| `src/lib/serverAuth.ts` | Token, CSRF, rate limit helpers |
| `data/` | File store (see DATABASE.md) |
| `extension/` | Chrome extension (separate from the web app) |
| `server.js` | Production start wrapper for standalone output |

Full map: [docs/CODEBASE_MAP.md](docs/CODEBASE_MAP.md).

## Critical business logic to protect

- `src/lib/serverAuth.ts`: token verification, admin check, CSRF and origin check. A mistake here opens the API.
- `src/lib/galleryService.ts`: single write path for gallery data, cache invalidation, trash, dedupe.
- `src/lib/r2.ts` and `src/lib/r2Sync.ts`: storage mirror. Wrong keys can overwrite user data.
- `src/lib/mcpOAuthStore.ts`, `mcpOAuthTokens.ts`, `mcpStore.ts`: MCP auth and key hashing.
- `firestore.rules`: default deny. Do not loosen without a security review.
- `src/lib/appearance.ts`: settings are clamped and migrated. Keep the clamp ranges and the storage key.
- `src/lib/thumbnailDedupe.ts`: duplicate detection. It runs on every gallery merge.

## Technical constraints

- The server is stateful: JSON files in `data/` are the source of truth. Do not assume multiple instances share memory.
- File writes use temp file + rename. Keep that pattern.
- Images go through `/api/media/[...key]` with an allowlist of keys and signed preview tokens.
- The app assumes Node.js runtime for API routes that touch `fs`.
- `data/` is tracked in Git for some files. Do not commit secrets (`data/r2-config.json` is gitignored).

## Conventions

- App Router only. Server code in `src/lib/**Service.ts` and `src/lib/**Store.ts`.
- API handlers: `checkRateLimit` first, then `requireUser` or `requireAdmin`, then zod validation, then service call, then `safeErrorResponse` on error.
- Client hooks in `src/lib/use*.ts`. React Query keys: `['gallery']`, `['gallery-facets']`, `['board-items']`.
- UI tokens from `src/app/globals.css`. Use semantic tokens, not raw hex.
- Path alias `@/*` maps to `src/*`.

## Things that must not break

- Public gallery still loads for signed-out users.
- Admin-only actions stay admin-only on the server, not only in the UI.
- Board data stays scoped to its owner.
- Existing `localStorage` keys keep working (migration in `appearance.ts`, `storage.ts`, `categories.ts`).
- MCP tools keep their permission checks.

## Known limitations (short)

- No automated test script in `package.json`. Test files exist but the runner command is not defined (`Unverified` how they run in CI).
- Several settings are per browser only and do not sync across devices.
- Pinterest sync is read-only and uses scraped/partner endpoints with rate limits.
- `README.md` was stale before 2026-12-13 and described features that no longer exist. See [docs/REMOVED_FEATURES.md](docs/REMOVED_FEATURES.md).

## Recent significant changes

- 2026-12-13 `a2ddd4a`: MCP support and build config update.
- 2026-11-20 `a1cde15`: UI aesthetic and theme update.
- 2026-11-14 `485970e`: rebrand to ThumbFeed.
- 2026-11-14 `3cc002e`: dedupe and storage logic changes.
- 2026-11-12 `5070842`: storage moved from Supabase to Cloudflare R2.

History: [CHANGELOG.md](CHANGELOG.md).

## Task navigation table

| Task | Docs to read | Source to inspect |
| --- | --- | --- |
| Change a setting or default | SETTINGS.md | `src/lib/appearance.ts`, `src/lib/mcpStore.ts`, `src/lib/pinterestTypes.ts`, `src/app/page.tsx` |
| Change how the gallery loads or filters | FEATURES.md (F-01), DATA_FLOW.md | `src/app/page.tsx`, `src/lib/useGallery.ts`, `src/app/api/gallery/route.ts`, `src/lib/galleryService.ts` |
| Change a thumbnail card or detail view | COMPONENTS.md, DESIGN_SYSTEM.md | `src/components/ThumbnailCard.tsx`, `src/components/ThumbnailModal.tsx`, `src/components/VirtualizedGalleryGrid.tsx` |
| Add or change an API route | API_REFERENCE.md, AUTHENTICATION.md | `src/app/api/**/route.ts`, `src/lib/serverAuth.ts` |
| Change auth or admin rules | AUTHENTICATION.md | `src/lib/authContext.tsx`, `src/lib/serverAuth.ts`, `firestore.rules` |
| Change storage or R2 | DATABASE.md, STORAGE_AND_CACHING.md | `src/lib/r2.ts`, `src/lib/r2Sync.ts`, `src/lib/galleryService.ts` |
| Change MCP tools or permissions | features/MCP_SERVER.md | `src/lib/mcpServer.ts`, `src/lib/mcpStore.ts`, `src/lib/mcpTypes.ts`, `src/app/api/mcp/route.ts` |
| Change Pinterest | features/PINTEREST.md | `src/lib/pinterest*.ts`, `src/components/pinterest/*`, `src/app/api/pinterest/**` |
| Change the upload flow | features/UPLOAD_AND_INGEST.md | `src/components/AddModal.tsx`, `src/lib/thumbnailUploadService.ts`, `src/app/api/r2/upload-thumbnail/route.ts` |
| Change visual style | DESIGN_SYSTEM.md | `src/app/globals.css`, `tailwind.config.ts`, `src/components/AppearanceSettingsPanel.tsx` |
| Fix a bug | KNOWN_ISSUES.md, relevant feature doc | Depends on the bug |
| Improve performance | PERFORMANCE.md | `src/lib/useGallery.ts`, `src/components/VirtualizedGalleryGrid.tsx`, `src/lib/galleryClientCache.ts` |
| Change the Chrome extension | features/CHROME_EXTENSION.md | `extension/` |
| Add a page | PAGES_AND_NAVIGATION.md | `src/app/**` |
| Update data shape | DATABASE.md, DATA_FLOW.md | `src/lib/types.ts`, `src/lib/*Service.ts` |

## Documentation index

Root: [AGENTS.md](AGENTS.md), [README.md](README.md), [CHANGELOG.md](CHANGELOG.md).

Docs: [APP_OVERVIEW](docs/APP_OVERVIEW.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [CODEBASE_MAP](docs/CODEBASE_MAP.md), [FEATURES](docs/FEATURES.md), [SETTINGS](docs/SETTINGS.md), [PAGES_AND_NAVIGATION](docs/PAGES_AND_NAVIGATION.md), [COMPONENTS](docs/COMPONENTS.md), [DESIGN_SYSTEM](docs/DESIGN_SYSTEM.md), [DATABASE](docs/DATABASE.md), [API_REFERENCE](docs/API_REFERENCE.md), [INTEGRATIONS](docs/INTEGRATIONS.md), [AUTHENTICATION](docs/AUTHENTICATION.md), [STATE_MANAGEMENT](docs/STATE_MANAGEMENT.md), [DATA_FLOW](docs/DATA_FLOW.md), [STORAGE_AND_CACHING](docs/STORAGE_AND_CACHING.md), [PERFORMANCE](docs/PERFORMANCE.md), [DEPENDENCIES](docs/DEPENDENCIES.md), [ENVIRONMENT](docs/ENVIRONMENT.md), [DEPLOYMENT](docs/DEPLOYMENT.md), [DEVELOPMENT_GUIDE](docs/DEVELOPMENT_GUIDE.md), [TESTING](docs/TESTING.md), [DECISIONS](docs/DECISIONS.md), [KNOWN_ISSUES](docs/KNOWN_ISSUES.md), [REMOVED_FEATURES](docs/REMOVED_FEATURES.md), [CURRENT_STATUS](docs/CURRENT_STATUS.md), [FEATURE_DEPENDENCIES](docs/FEATURE_DEPENDENCIES.md), [features/MCP_SERVER](docs/features/MCP_SERVER.md), [features/PINTEREST](docs/features/PINTEREST.md), [features/UPLOAD_AND_INGEST](docs/features/UPLOAD_AND_INGEST.md), [features/CHROME_EXTENSION](docs/features/CHROME_EXTENSION.md).

## Onboarding prompt for a new AI model

Copy this into a new conversation:

```text
You are working on ThumbFeed, a Next.js 15 thumbnail inspiration app.
1. Read AGENTS.md, then PROJECT_BRAIN.md in the repo root.
2. Read only the docs files that PROJECT_BRAIN.md lists for my task.
3. Open the source files those docs point to and confirm the real behavior.
4. Make the smallest safe change. Keep existing features and server-side access checks.
5. After the change, update the affected docs, CHANGELOG.md and docs/CURRENT_STATUS.md, then run npm run docs:check.
Do not invent features or paths. If a doc disagrees with the code, trust the code and fix the doc.
```
