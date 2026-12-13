# Features

Last verified: 2026-12-13 (`Verified from source code`)

Status values: Active, Partially implemented, Experimental, Disabled, Deprecated, Broken, Unverified.

Features are grouped. Each has a stable id. Complex features have their own file in `docs/features/`.

## F-01 Gallery browsing and filtering

Status: Active. Entry: `/`.

Purpose: Let anyone browse the shared thumbnail library and narrow it fast.

Sub-features:

| ID | Sub-feature | Behavior |
| --- | --- | --- |
| F-01.1 | Masonry wall | 2 to 6 columns, default 4. Saved in `localStorage` `thumbfeed_columns` |
| F-01.2 | Virtualized scrolling | Only visible tiles render. Scroll position restores per section |
| F-01.3 | Infinite paging | Page size 36, max 100 per request, appends on scroll |
| F-01.4 | Search | Debounced 300 ms, server matches title, creator, tags, OCR text |
| F-01.5 | Niche filter | One niche at a time, "All" by default |
| F-01.6 | Style filter | Multi-select visual styles |
| F-01.7 | Colour filter | Multi-select colour families |
| F-01.8 | Sort | `latest`, `popular`, `random` (default random with seed 882391) |
| F-01.9 | Shuffle | New random seed, resets the list |
| F-01.10 | Card info toggle | Shows title and creator on the tile when on |
| F-01.11 | View mode | Gallery mode (clean) or detail mode (titles and creators) |
| F-01.12 | Empty and loading states | Loader on first load, empty message when no result |
| F-01.13 | Error recovery | A toast shows on failure; the list stays usable |

Data: `GET /api/gallery`, `GET /api/gallery/facets`. Store: `data/thumbnails.json`.

How it works: `src/lib/useGallery.ts` builds a query key from the filter state and calls the API with a cursor. The server filters, sorts, slices, and returns an ETag. The client keeps pages in React Query and an IndexedDB cache (`galleryClientCache.ts`).

Limitations: no saved filter sets. Search is substring matching, not fuzzy. Random order is stable only while the seed holds.

Tests after a change: filter combinations, page 2 without duplicates, empty result, signed-out access.

## F-02 Thumbnail detail modal

Status: Active. Opened from a card.

Sub-features: full image, zoom, colour chips with copy to clipboard, download as JPG or PNG, open source URL, view title, creator, views, published time, niche, styles, tags, detected text, notes, emotion. Admin sees edit and delete buttons.

Data: item from the list, plus `/api/media/[...key]` for the image.

Limitations: OCR text and "why it converts" notes are shown only if stored. There is no AI generation in this version (see REMOVED_FEATURES).

## F-03 Boards (moodboards)

Status: Active. Requires sign-in.

Sub-features: create board, rename, delete, add or remove thumbnails, view a board in the drawer, open a board from the sidebar, export the board as JSON.

Data: `GET/POST /api/boards`, `POST /api/boards/items`. Store: `data/users/<uid>/boards.json` and R2 `_app_data/users/<uid>/boards.json`.

Rules: board name up to 120 characters, description up to 500, up to 2000 ids, up to 200 boards.

Limitations: export is JSON only. No public sharing link.

## F-04 Add thumbnails and posters

Status: Active. Admin only. Full detail: [features/UPLOAD_AND_INGEST.md](features/UPLOAD_AND_INGEST.md).

Sub-features: file upload (drag and drop or picker), paste image URL, YouTube video link, YouTube channel import, Pinterest pin import, media kind thumbnail or poster, category assignment, board assignment at save time, cloud upload progress, R2 not-connected warning.

Limits: client image up to 15 MB, MCP upload up to 10 MB, batch up to 100 items. Server resize: longest side 1280 for thumbnails, 1000 for posters, JPEG quality 82, plus a 400 px WebP variant at quality 75.

## F-05 Edit and delete thumbnails

Status: Active. Admin only.

Sub-features: edit title, creator, views estimate, and image URL; delete one item with confirmation; delete a category from all items; permanent removal also deletes the R2 object; deleted keys are tracked so sync does not restore them.

Data: `POST /api/thumbnails/update`, `POST /api/thumbnails/delete`, `POST /api/thumbnails/delete-category`. Store: thumbnails, `data/deleted.json`, `data/trash.json`.

The update route accepts only `title`, `creator`, and `viewsEstimate`, plus `id` or `imageUrl` as the selector. Niche, styles, tags, colours, and notes keep their values (`Verified from source code`, `src/app/api/thumbnails/update/route.ts`).

## F-06 Categories

Status: Active. Read for everyone, write for admins.

Sub-features: list categories in the sidebar, filter by them, add a category, remove a category, 21 defaults seeded from `src/lib/categories.ts`.

Data: `GET/POST /api/categories`. Store: `data/categories.json` plus a browser copy in `localStorage` `thumbfeed_active_categories_v2`.

Rules: 1 to 60 characters per category, up to 120 categories.

## F-07 Appearance and glass settings

Status: Active. Detail: [SETTINGS.md](SETTINGS.md).

Sub-features: glass style presets (liquid, clear, frosted, smoked, prism), glass blur, glass opacity, top glow, button glow, background blur, background dim, 9 wallpaper presets, custom image URL or file (stored in IndexedDB), performance mode, reset.

When `liquid` is selected, the settings show a live GPU preview of real liquid glass (`LiquidGlassPreview.tsx`). It refracts the current background image, or `/assets/liquid-glass/clarity.png` when no custom image is set. The Glass Blur slider controls its frost. Performance Mode hides the preview because it needs WebGL 2.

Logged-out users can use it. It is stored in the browser only.

## F-08 Profile and account

Status: Active. Requires sign-in.

Sub-features: show name and avatar, edit display name, set a custom photo (URL or uploaded image), sign out, delete account with a Google reauthentication prompt.

Data: `GET/POST/DELETE /api/profile`. Store: `data/user-profile.json`, `data/users/<uid>/profile.json`, R2 mirror, Firestore `users/{uid}`.

Delete account removes: local user folder, R2 profile and boards, Firestore user doc and their `collections` docs, Firebase user, and local browser data. It does not delete gallery thumbnails (`Verified from source code`, `deleteCurrentUserAccount`).

## F-09 Pinterest workspace

Status: Active. Requires sign-in. Full detail: [features/PINTEREST.md](features/PINTEREST.md).

Sub-features: connect with OAuth or a pasted token, choose boards, sync pins, view pins in a grid or masonry layout, search pins, select pins, move selected pins to ThumbFeed thumbnails (admin), sync now, auto sync on an interval, rate limit display, disconnect.

## F-10 Cloudflare R2 storage

Status: Active. Admin only.

Sub-features: enter account id, access key, secret, bucket, public URL; test connection; status display; pull data from R2; automatic mirror of thumbnails, categories, boards, profile, deleted keys; image upload and delete.

Data: `POST /api/r2/connect`, `GET /api/r2/status`, `POST /api/r2/sync`, `POST /api/r2/upload-thumbnail`. Config: env vars or `data/r2-config.json`.

Detail: [STORAGE_AND_CACHING.md](STORAGE_AND_CACHING.md).

## F-11 MCP server

Status: Active. Full detail: [features/MCP_SERVER.md](features/MCP_SERVER.md).

Sub-features: 28 tools, per-key permissions and presets, API key create and revoke, expiry, audit log, OAuth 2.1 with PKCE, dynamic client registration, client metadata documents, consent screen, token and refresh, revoke, global settings, diagnostics, signed image URLs, public read-only mode, compact paged list results, and a plain-language settings screen with Connect apps first.

## F-12 Chrome extension

Status: Active, separate from the web app. Detail: [features/CHROME_EXTENSION.md](features/CHROME_EXTENSION.md).

Sub-features: detect a YouTube watch page, show the maxres thumbnail, download it, save a record to `chrome.storage.local`.

Limitations: saved items stay inside the extension. There is no sync to the ThumbFeed server.

## F-13 Static and legal pages

Status: Active. `/about`, `/privacy`, `/terms`, `/extension-guide`, `/pinterest-guide`.

Content is hard-coded text in the page files. No CMS.

## F-14 Small UI behavior (cross-cutting)

| Behavior | Where |
| --- | --- |
| `Ctrl/Cmd + K` focuses search | `src/components/AppHeader.tsx`, `PinterestToolbar.tsx` |
| `Escape` closes modals and drawers | All modal components |
| `Enter` or `Space` activates custom clickable elements | `ThumbnailCard.tsx`, `FilterPillBar.tsx` |
| Toast message after actions | `src/app/page.tsx` |
| Sidebar collapse and mobile drawer | `AppSidebar.tsx`, `page.tsx` |
| Scroll restore per section | `VirtualizedGalleryGrid.tsx`, `sessionStorage` |
| Confirmation dialogs | `DeleteConfirmModal.tsx`, board modal |
| Download button | `ThumbnailModal.tsx`, JPG or PNG |
| JSON export | `MoodboardDrawer.tsx` |

## Feature count

Active feature groups: 14 (F-01 to F-13 plus F-14 for cross-cutting UI behavior).

The gallery has 13 numbered sub-features (F-01.1 to F-01.13). The other features list their sub-features in groups in this file and in `docs/features/`.

Unverified: whether the poster wall is still reachable from the UI. `poster` media kind exists in `AddModal` and `useGallery`, but no visible entry to the poster section was found. See KNOWN_ISSUES.
