# Codebase map

Last verified: 2026-12-13 (`Verified from source code`)

Paths are from the repository root. Line counts are approximate and change often; rely on paths and symbol names, not line numbers.

## Top level

| Path | Purpose | Notes |
| --- | --- | --- |
| `AGENTS.md` | Rules for AI agents | Read first |
| `PROJECT_BRAIN.md` | Central project memory | Read second |
| `README.md` | Human overview | Rewritten 2026-12-13 |
| `CHANGELOG.md` | Change history | Rebuilt from Git |
| `docs/` | Documentation set | See index in PROJECT_BRAIN |
| `src/` | App source | Next.js App Router |
| `data/` | Runtime JSON store | Tracked partly; see DATABASE.md |
| `public/` | Static assets, logos, icons | Served at `/` |
| `extension/` | Chrome MV3 extension | Not part of the web bundle |
| `scripts/` | Dev and migration scripts | `make-logo.js`, `make-app-icon.js`, `upload_local_thumbnails_to_r2.mjs` |
| `server.js` | Production start wrapper | Runs standalone server on 0.0.0.0:3000 |
| `next.config.mjs`, `tailwind.config.ts`, `postcss.config.mjs`, `tsconfig.json` | Build and style config | |
| `firestore.rules`, `firestore.rules.test.ts`, `security_spec.md`, `firebase-blueprint.json` | Security model for Firestore | Default deny |
| `firebase-applet-config.json` | Public Firebase config | Public by design |
| `metadata.json` | App metadata | Build or host metadata |
| `.dockerignore`, `.gcloudignore` | Container and Cloud Run ignore lists | Hints at deploy targets |
| `package.json`, `package-lock.json`, `bun.lock` | Dependencies | Two lockfiles exist |

## `src/app` (pages and API)

| File | Purpose |
| --- | --- |
| `layout.tsx` | Root layout, providers, font, `dark` class |
| `page.tsx` | Main app shell. State, filters, date range of views, wiring of all panels. ~1150 lines |
| `globals.css` | Design tokens, light and dark palettes, glass utilities |
| `admin/page.tsx` | Admin curation page: URL preview, upload, edit fields, R2 status |
| `about/page.tsx`, `privacy/page.tsx`, `terms/page.tsx` | Static pages |
| `extension-guide/page.tsx`, `pinterest-guide/page.tsx` | Static guides, link back to `/` |
| `oauth/authorize/page.tsx` | MCP OAuth consent screen |
| `error.tsx`, `global-error.tsx` | Error boundaries, sessionStorage guard against loops |
| `fonts/Coconat-Regular.otf` | Display font asset (usage `Unverified`) |

API route folders (one row each, all under `src/app/api/`):

| Route | Methods | Purpose |
| --- | --- | --- |
| `gallery` | GET | Paged, filtered gallery; ETag and 15s cache |
| `gallery/facets` | GET | Filter facets and counts |
| `boards` | GET, POST | List and save the user's boards |
| `boards/items` | POST | Resolve board item details |
| `categories` | GET, POST | Read and write the category list (POST is admin) |
| `thumbnails/update` | POST | Edit thumbnail metadata (admin) |
| `thumbnails/delete` | POST | Permanent delete plus R2 removal (admin) |
| `thumbnails/delete-category` | POST | Strip one category from many thumbnails (admin) |
| `profile` | GET, POST, DELETE | Read, save, delete the user's profile data |
| `r2/connect` | POST | Save and test R2 credentials (admin) |
| `r2/status` | GET | Report R2 configuration (admin) |
| `r2/sync` | POST | Pull R2 data into local files (admin) |
| `r2/upload-thumbnail` | POST | Optimize and store images, save metadata (admin) |
| `youtube/channel` | POST | Extract videos from a channel (admin) |
| `youtube/details` | POST | Fetch metadata for up to 30 video ids (admin) |
| `pinterest/config` | GET, POST, DELETE | App credentials and connection state |
| `pinterest/connect-token` | POST | Connect with a pasted access token |
| `pinterest/disconnect` | POST | Remove stored Pinterest token |
| `pinterest/oauth/url` | GET | Build the Pinterest OAuth URL |
| `pinterest/oauth/callback` | GET | OAuth redirect target |
| `pinterest/oauth/complete` | POST | Finish OAuth from a pasted callback URL |
| `pinterest/boards` | GET, POST | List boards, save selected boards |
| `pinterest/pins` | GET | List pins for a board |
| `pinterest/sync` | POST | Plan, step, or complete a sync |
| `pinterest/preferences` | PATCH | Sync interval, layout, columns |
| `pinterest/extract` | POST | Extract pins from URLs or pasted text (admin) |
| `pinterest/media` | GET | Proxy Pinterest images |
| `pinterest/test` | POST | Test the connection |
| `mcp` | POST, GET, DELETE, OPTIONS, HEAD | MCP transport and tool calls |
| `mcp-settings` | GET, PATCH | Global MCP settings |
| `mcp-settings/keys`, `keys/[id]` | GET, POST, PATCH, DELETE | API keys |
| `mcp-settings/logs` | GET, DELETE | Audit log |
| `mcp-settings/oauth/clients`, `clients/[id]` | GET, POST, PATCH, DELETE | OAuth clients |
| `mcp-settings/oauth/grants`, `grants/[id]` | GET, PATCH, DELETE | Consent grants |
| `mcp-settings/oauth/diagnostics` | POST | OAuth diagnostics |
| `mcp-settings/test` | POST | Test an MCP key |
| `mcp-settings/image-diagnostics` | POST | Check signed image behavior |
| `oauth/register` | POST | Dynamic client registration |
| `oauth/token` | POST | Token and refresh endpoint |
| `oauth/revoke` | POST | Revoke token |
| `oauth/authorize` | GET | Authorization entry, redirects to the consent page |
| `oauth/authorize/inspect` | GET | Load consent details |
| `oauth/authorize/decision` | POST | Approve or deny |
| `media/[...key]` | GET, HEAD, OPTIONS | Image stream with allowlist and signed tokens |

Discovery routes: `src/app/.well-known/{openid-configuration,oauth-authorization-server,oauth-protected-resource,jwks.json}/route.ts` and the `api/mcp` variants. They return MCP and OAuth metadata.

## `src/components`

| File | Purpose |
| --- | --- |
| `AddModal.tsx` | Big add flow: upload, YouTube, Pinterest, boards, R2, progress (~3500 lines) |
| `AppSidebar.tsx` | Navigation, boards list, categories, settings drawer, account, delete account |
| `AppHeader.tsx` | Search, filters toggle, column zoom, view mode, shuffle, add button |
| `AppearanceSettingsPanel.tsx` | Glass style, sliders, wallpaper, custom background, performance mode |
| `ThumbnailCard.tsx` | One tile: image, hover controls, save to board, delete |
| `ThumbnailModal.tsx` | Detail view: zoom, colours, download JPG/PNG, source link, edit/delete |
| `VirtualizedGalleryGrid.tsx` | Masonry layout, virtualization, scroll restore |
| `FilterPillBar.tsx` | Filter pills for niche, style, colour |
| `MoodboardDrawer.tsx` | Board drawer and JSON export |
| `DeleteConfirmModal.tsx` | Confirmation dialog for delete |
| `CloudflareStorageModal.tsx` | R2 credential form and test, opened from `AddModal` |
| `McpSettingsPanel.tsx` | MCP settings, keys, OAuth clients, grants, tools, logs (~2400 lines) |
| `GlassBackdrop.tsx` | Animated background layers |
| `InitialLoader.tsx` | First-load screen |
| `buttons/slate-chip-switch.tsx` | Reusable switch |
| `icons/AppIcons.tsx`, `icons/AppLogo.tsx`, `icons/PinterestIcon.tsx` | Icon set |
| `pinterest/PinterestWorkspace.tsx` | Pinterest tab shell |
| `pinterest/PinterestGallery.tsx` | Pinterest pin grid |
| `pinterest/PinterestToolbar.tsx` | Pinterest controls: search, layout, select, sync |
| `pinterest/PinterestBoardModal.tsx` | Pick Pinterest boards |
| `pinterest/PinterestConnectOptions.tsx` | Connect with OAuth or token |
| `pinterest/PinterestSettingsPanel.tsx` | Pinterest settings tab |
| `pinterest/PinterestPinModal.tsx` | Pin detail |

## `src/lib` (logic)

Grouped by area. All files are under `src/lib/`.

Data and API:

| File | Purpose |
| --- | --- |
| `types.ts` | `ThumbnailItem`, `CollectionBoard`, `FilterState`, niche and style unions |
| `galleryService.ts` | Thumbnail read/write, paging, facets, trash, dedupe, R2 scan, stats |
| `boardsService.ts` | Per-user boards in local files and R2 |
| `categoriesService.ts` | Category list read/write |
| `storage.ts` | Browser storage, legacy Firestore sync, board helpers |
| `firebase.ts` | Firebase init, Google sign-in, account deletion |
| `firestore.ts` | Firestore client for the configured database id |
| `authContext.tsx` | `AuthProvider`, `useAuth`, admin allowlist |
| `serverAuth.ts` | ID token verify, admin check, CSRF and CORS, client IP, security log |
| `rateLimit.ts` | File-backed rate limit buckets |
| `r2.ts` | S3 client, config load/save, upload/download/delete/list, URL helpers |
| `r2Sync.ts` | Pull R2 data to local files |
| `thumbnailUploadService.ts` | Image decode, resize, JPEG and WebP variants, batch save |
| `extractorsService.ts` | YouTube and Pinterest URL parsing and scraping |
| `ssrfFetch.ts` | Safe outbound fetch with private IP blocking |
| `urlSafety.ts` | URL checks used by client and server |
| `imageOptimizer.ts`, `imagePreload.ts`, `dimensions.ts` | Client image helpers |
| `colorExtract.ts`, `colorFamilies.ts` | Dominant colour and colour family mapping |
| `thumbnailDedupe.ts` | Duplicate detection keys |
| `formatViews.ts` | View count formatting |
| `galleryClientCache.ts` | IndexedDB response cache (10 min) |
| `youtubeMetadataCache.ts` | localStorage YouTube metadata cache |
| `useGallery.ts` | React Query hooks, page size 36, facets, board items |
| `usePinterest.ts` | Pinterest state, auto-sync loop, layout persistence |
| `theme.ts` | Light/dark theme helpers (not wired to the root layout) |
| `bgStorage.ts` | IndexedDB background image store |
| `appearance.ts` | Appearance defaults, clamping, presets, CSS variable output |
| `appearanceContext.tsx` | Appearance provider, persistence, migration |
| `QueryProvider.tsx` | React Query client defaults |
| `categories.ts` | Default category list, localStorage helpers |
| `cn.ts` | `clsx` + `tailwind-merge` helper |

MCP:

| File | Purpose |
| --- | --- |
| `mcpServer.ts` | Tool registration and handlers (28 tools) |
| `mcpStore.ts` | Settings, API keys, audit log |
| `mcpTypes.ts` | Permission ids, presets, record types |
| `mcpGalleryWidget.ts` | HTML widget returned by image tools |
| `mcpMediaTokens.ts` | Signed media URLs |
| `mcpOAuthStore.ts` | Clients, codes, grants, dynamic registration limits |
| `mcpOAuthTokens.ts` | JWT issue and verify, TTLs |
| `mcpOAuthScopes.ts` | Scope to permission mapping |
| `mcpOAuthHttp.ts` | OAuth error responses and headers |

Pinterest:

| File | Purpose |
| --- | --- |
| `pinterestClient.ts` | Pinterest REST calls |
| `pinterestStore.ts` | Credentials, encryption key, per-user state |
| `pinterestTypes.ts` | Types, defaults, API bases, scopes |
| `pinterestClientCache.ts` | IndexedDB cache for Pinterest state |
| `pinterestRequest.ts` | Request wrapper and error mapping |

Tests: `appearance.test.ts`, `formatViews.test.ts`, `mcpGallery.test.ts`, `mcpOAuth.test.ts`, `pinterest.test.ts`, `rateLimit.test.ts`, `serverAuth.test.ts`, `ssrfFetch.test.ts`, `thumbnailDedupe.test.ts`, `urlSafety.test.ts`. Root: `firestore.rules.test.ts`.

## Reverse lookup

| Feature | UI | Logic | API | Store |
| --- | --- | --- | --- | --- |
| Gallery | `page.tsx`, `VirtualizedGalleryGrid.tsx`, `ThumbnailCard.tsx`, `FilterPillBar.tsx`, `AppHeader.tsx` | `useGallery.ts`, `galleryService.ts` | `api/gallery`, `api/gallery/facets` | `data/thumbnails.json` |
| Detail modal | `ThumbnailModal.tsx` | `formatViews.ts`, `urlSafety.ts` | `api/media/[...key]` | R2 images |
| Boards | `MoodboardDrawer.tsx`, `AddModal.tsx`, `AppSidebar.tsx` | `storage.ts`, `boardsService.ts` | `api/boards`, `api/boards/items` | `data/users/<uid>/boards.json`, R2 `_app_data/users/<uid>/boards.json` |
| Add and ingest | `AddModal.tsx`, `admin/page.tsx` | `thumbnailUploadService.ts`, `extractorsService.ts`, `imageOptimizer.ts` | `api/r2/upload-thumbnail`, `api/youtube/*`, `api/pinterest/extract` | `data/thumbnails.json`, R2 |
| Edit and delete | `ThumbnailModal.tsx`, `admin/page.tsx`, `DeleteConfirmModal.tsx` | `galleryService.ts` | `api/thumbnails/*` | `data/thumbnails.json`, `data/deleted.json`, `data/trash.json`, R2 |
| Categories | `AppSidebar.tsx`, `AddModal.tsx`, `FilterPillBar.tsx` | `categoriesService.ts`, `categories.ts` | `api/categories` | `data/categories.json`, `localStorage thumbfeed_active_categories_v2` |
| Appearance | `AppearanceSettingsPanel.tsx`, `GlassBackdrop.tsx` | `appearance.ts`, `appearanceContext.tsx`, `bgStorage.ts` | none | `localStorage thumbfeed_appearance_v3`, IndexedDB `thumbfeed_media_db` |
| Profile | `AppSidebar.tsx` | `firebase.ts`, `authContext.tsx` | `api/profile` | `data/user-profile.json`, `data/users/<uid>/profile.json`, R2 |
| Pinterest | `components/pinterest/*`, `PinterestSettingsPanel.tsx` | `usePinterest.ts`, `pinterestClient.ts`, `pinterestStore.ts` | `api/pinterest/*` | `data/pinterest/*`, IndexedDB `thumbfeed_pinterest_client_cache_v1` |
| MCP | `McpSettingsPanel.tsx`, `oauth/authorize/page.tsx` | `mcpServer.ts`, `mcpStore.ts`, `mcpOAuth*.ts` | `api/mcp`, `api/mcp-settings/*`, `api/oauth/*` | `data/mcp/*` |
| Auth | `AppSidebar.tsx` sign-in | `authContext.tsx`, `serverAuth.ts`, `firebase.ts` | all protected routes | Firebase, browser session |
| Chrome extension | `extension/popup.html`, `popup.js` | none | none | `chrome.storage.local` |

## Side effects to watch

- Editing `src/lib/types.ts` changes the API data shape and cached client data.
- Editing `src/lib/galleryService.ts` touches the gallery, facets, board items, trash, MCP stats, and R2 sync.
- Editing `src/lib/appearance.ts` changes every screen and may reset saved settings if keys change.
- Editing `serverAuth.ts` affects every protected route.
- Editing `src/components/ThumbnailCard.tsx` affects the whole wall and therefore perceived performance.
