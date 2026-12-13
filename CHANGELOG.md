# Changelog

This file records meaningful changes. It was rebuilt from Git history on 2026-12-13 (`Verified from Git history`). Commit messages are the source. Earlier history before `cee7226` does not exist.

Category order inside an entry: Added, Changed, Fixed, Removed, Deprecated, Performance, Design, Technical.

## [2026-12-13] ChatGPT can render the gallery

### Fixed

- ChatGPT did not show thumbnail images in chat. Its widget template now uses the required `text/html+skybridge` MIME type at `ui://widget/thumbfeed-gallery-chatgpt.html`, and `openai/outputTemplate` points there. Claude and other MCP Apps hosts keep `text/html;profile=mcp-app`. Files: `src/lib/mcpGalleryWidget.ts`, `src/lib/mcpServer.ts`.

### Added

- ChatGPT invocation strings and a widget description in the tool metadata.

## [2026-12-13] MCP usability and efficiency pass

### Changed

- MCP list tools (`list_thumbnails`, `search_thumbnails`, `get_collection`, `list_trash`) now return compact JSON with `hasMore` and `nextPage` or `nextOffset`. `list_thumbnails` and `search_thumbnails` default to a concise item shape and accept `responseFormat: detailed` to get notes and OCR text. See `src/lib/mcpServer.ts`.
- `search_thumbnails` can page, and it applies style and colour filters inside a collection.
- Tool descriptions now say when not to use a tool and name the correct sibling. Write tools carry safety hints for clients.
- MCP server instructions now explain the library, the default flow, paging, and permission errors.
- `/api/mcp` echoes the client protocol version when the client sends one.

### Fixed

- `organize_collection_thumbnails` had a permission check with two identical branches. It is now one check, and `move_from` without `sourceCollectionId` returns a clear error.
- Original quality image requests are capped at 2 MB.
- Public read-only connections get a clear error when a category change is attempted.
- Not-found errors now say which call gets a valid ID.

### Design

- MCP settings open on `Connect apps`, use plain labels (`Connect apps`, `Access keys`, `Advanced`, `Tools`, `Activity`), and add a 3-step plain-language card with the current access state. The tool count fallback is no longer hard-coded to 24.

## [2026-12-13] MCP support

### Added

- MCP server at `/api/mcp` with 26 tools for thumbnails, collections, categories, stats, and settings (`src/lib/mcpServer.ts`, `src/app/api/mcp/route.ts`).
- MCP API keys, permission presets, audit log, OAuth 2.1 clients with PKCE, dynamic registration, and client metadata documents (`src/lib/mcpStore.ts`, `src/lib/mcpOAuthStore.ts`, `src/lib/mcpOAuthTokens.ts`).
- MCP settings panel and metadata endpoints for discovery (`/.well-known/*`), plus signed image URLs (`src/lib/mcpMediaTokens.ts`).

### Technical

- Commit `a2ddd4a`: "feat: add Model Context Protocol support and update build config".
- Build config now avoids dev/prod cache clashes with `distDir` switching (`.next-dev` for dev) in `next.config.mjs`.

## [2026-11-20] UI aesthetic and theme update

### Design

- Commit `a1cde15`: visual refresh. `src/app/globals.css` token work and component styling changed.

## [2026-11-14] Rebrand to ThumbFeed

### Changed

- Commit `485970e`: project renamed from ThumbVault to ThumbFeed. Old storage keys and some file names keep the `thumbvault` prefix so saved data still works.
- Scripts `scripts/pinterest_importer.py` and `scripts/fetch_pinterest_board.py`, the AI tagger route (`src/app/api/ai-tagger/route.ts`), `src/lib/gemini.ts`, mock data, and the old poster sync route were deleted in this commit. See [docs/REMOVED_FEATURES.md](docs/REMOVED_FEATURES.md).

### Added

- Pinterest integration grew its own workspace, settings, and sync flow (`src/lib/pinterest*.ts`, `src/components/pinterest/*`).

## [2026-11-14] Dedupe, storage, and metadata

### Added

- Metadata editing for thumbnails (`PATCH`/`POST` flow through `/api/thumbnails/update` and `updateGalleryItemMetadata`).
- Stronger upload validation (`src/lib/thumbnailUploadService.ts`) and admin auth checks (`src/lib/serverAuth.ts`).

### Fixed

- Duplicate thumbnails were reappearing. Dedupe now keys on image URL, hash, and generic thumbnail bases (`src/lib/thumbnailDedupe.ts`).

### Technical

- Rate limit store persisted to `data/rate-limits.json` with debounced flush (`src/lib/rateLimit.ts`).

## [2026-11-12] Cloudflare R2 and delete flow

### Added

- Optimistic delete with R2 object removal.
- Automatic data sync when R2 is connected (`src/lib/r2Sync.ts`, `/api/r2/sync`).

### Removed

- Supabase storage. Files `src/lib/supabase.ts`, `src/lib/supabaseServer.ts`, and `/api/supabase/upload-thumbnail` were deleted (commit `5070842`).

## [2026-11-12] UI redesign

### Design

- Commit `2058d8a`: Obsidian dark theme, new font, expanding toggles, unified 14px radius, independent category scroll, redesigned Add modal.

### Removed

- Old header, dock, search modal, and other components replaced by the current `AppHeader`, `AppSidebar`, and `FilterPillBar` (commit `b8ad641`).

## [2026-10-04 to 2026-10-05] Egress and stability fixes

### Performance

- Paged gallery with small WebP variants to cut egress (`de97802`).
- Thumbnail batch processing optimized (`12cf97a`).
- Removed a 5 second refetch loop, trimmed queries, cached uploads (`ce70772`).

### Fixed

- Deleted posters came back from `localStorage` sync.
- Poster wall flickered and forced image sizes.
- Upload persistence and dev auth issues; colour extraction added.

### Removed

- Seeded TMDB poster set (`3511bf1`). The poster media kind still exists for manual uploads.

## [2026-09-28 to 2026-10-03] Early gallery features

### Added

- View mode toggle, posters wall, instant delete, search, and paging.
- 15 target categories across filter surfaces and vision bulk-tag scripts (`2dbcd99`).

### Design

- Design system rebuild and rendering fixes (`b8ad641`).

### Technical

- Realtime sync with Firestore, better URL parsing (`a48a120`).
- Database hardening and branding (`57648d3`).

## [2026-09-16] First release

### Added

- Next.js project boilerplate and a Chrome extension for YouTube thumbnails (`565d6f3`).
- Initial commit `cee7226`.

Baseline note: history before `cee7226` is not available in this repository. Do not invent it.
