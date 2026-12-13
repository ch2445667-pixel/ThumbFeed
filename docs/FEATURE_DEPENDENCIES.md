# Feature dependencies

Last verified: 2026-12-13 (`Verified from source code`)

Use this before you change a shared file. If your feature is in the left column, check the right column too.

## Shared foundations

| Foundation | Used by | Change risk |
| --- | --- | --- |
| `src/lib/types.ts` | Gallery, boards, MCP, uploads, Pinterest move | High: changes every data surface |
| `src/lib/galleryService.ts` | Gallery, facets, boards items, delete, edit, MCP, R2 sync, stats | High |
| `src/lib/serverAuth.ts` | Every protected route, MCP key checks | High (security) |
| `src/lib/rateLimit.ts` | Every API route | Medium |
| `src/lib/r2.ts` | Uploads, delete, sync, media route, boards, profile | High (data loss) |
| `src/lib/storage.ts` | Boards, legacy cache, posters | Medium |
| `src/lib/appearance.ts` + `appearanceContext.tsx` | Every screen | Medium (visual) |
| `src/components/AppSidebar.tsx` | Every page, account, settings | Medium |
| `src/components/VirtualizedGalleryGrid.tsx` + `ThumbnailCard.tsx` | Gallery, boards, poster view | Medium (perf) |
| `src/lib/thumbnailDedupe.ts` | Upload, gallery merge, sync | Medium (data loss if wrong) |
| `src/lib/urlSafety.ts` + `ssrfFetch.ts` | Extractors, media, MCP images, profile photo | Medium (security) |

## Feature to feature

| Feature | Depends on | Depended on by | Shared state and endpoints |
| --- | --- | --- | --- |
| F-01 Gallery | F-06 categories, F-10 R2 (images) | F-02 detail, F-03 boards, F-11 MCP | `/api/gallery`, facets, `thumbnails.json` |
| F-02 Detail | F-01 | none | item data, `/api/media` |
| F-03 Boards | F-01, auth, F-10 (R2 mirror) | F-04 (board assign), F-09 (move pins) | `/api/boards`, `/api/boards/items`, `['board-items']` |
| F-04 Add | F-06 categories, F-10 R2, F-03 boards | F-01 | `/api/r2/upload-thumbnail`, `/api/youtube/*`, `/api/pinterest/extract` |
| F-05 Edit/delete | F-01, F-10 | F-01, MCP trash | `/api/thumbnails/*`, `deleted.json`, `trash.json` |
| F-06 Categories | none | F-01, F-04 | `/api/categories`, `categories.json` |
| F-07 Appearance | none | Every screen | `thumbfeed_appearance_v3`, CSS variables |
| F-08 Profile | auth, F-10 | Sidebar display, F-09 | `/api/profile`, Firestore `users` |
| F-09 Pinterest | auth, F-08 (account), F-04 (move pins) | none | `/api/pinterest/*`, `data/pinterest/*`, IndexedDB |
| F-10 R2 | env or admin config | F-01 images, F-03, F-04, F-05, F-08 | `/api/r2/*`, `_app_data/*` |
| F-11 MCP | F-01, F-03, F-05, F-06, auth, F-10 image links | none | `/api/mcp`, `data/mcp/*` |
| F-12 Extension | YouTube | none (standalone) | `chrome.storage.local` |
| F-13 Static pages | none | none | none |

## Change impact examples

- Change `ThumbnailItem` shape: affects gallery API, client cache, upload, MCP tools, board items, detail modal. Old records need defaults.
- Change `galleryService.queryGalleryPage` sorting: affects facets, gallery UI, MCP list tools.
- Change auth email check: affects admin UI, all admin routes, MCP key creation for admins, and Firestore rules expectations.
- Change `thumbnailUploadService` resize sizes: existing `thumbSmallUrl` records keep old sizes. A backfill would be needed.
- Change media allowlist: gallery images, detail modal, MCP images, and Pinterest proxies can all 404.
- Change board id format: Firestore rules id regex, local files, and exports.
- Change appearance storage key: every returning user loses their look unless a migration runs.
- Change `/api/gallery` page size: infinite scroll and client cache assumptions.

## Regression tests after a cross-feature change

| If you touched | Also check |
| --- | --- |
| Gallery service or types | Boards drawer, MCP list, admin edit, R2 sync, delete |
| Auth or cookies | Signed-out gallery, admin page, MCP key routes, profile delete |
| R2 or media | Gallery images, detail download, delete, upload, MCP image tool |
| Appearance | Sidebar, header, modals, mobile drawer, Pinterest tab |
| Categories | Header filter, add modal, sidebar manager, gallery results |
| Boards | Card save, add modal, drawer export, Pinterest move |
| MCP store or OAuth | Settings panel, consent page, key test, audit log |
