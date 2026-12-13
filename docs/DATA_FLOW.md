# Data flow

Last verified: 2026-12-13 (`Verified from source code`)

## 1. Browse the gallery

```mermaid
sequenceDiagram
  participant U as User
  participant P as page.tsx
  participant H as useGallery
  participant API as /api/gallery
  participant S as galleryService
  participant F as data/thumbnails.json
  U->>P: pick filter
  P->>H: filter state, debounced search
  H->>API: GET with params and ETag
  API->>S: queryGalleryPage
  S->>F: read (60 s memory cache)
  S-->>API: items, total, nextCursor, etag
  API-->>H: 200 or 304
  H-->>P: pages
  P-->>U: grid
```

Steps: filter change -> query key change -> fetch -> validate -> filter, sort, slice -> ETag -> client cache (React Query and IndexedDB) -> render.

Failure: 429 shows a rate limit toast. 500 shows a generic error and keeps the old list.

## 2. Add a thumbnail (admin)

```mermaid
sequenceDiagram
  participant A as AddModal
  participant U as /api/r2/upload-thumbnail
  participant T as thumbnailUploadService
  participant R as R2
  participant G as galleryService
  A->>A: optimize image in browser
  A->>U: POST items (chunks of 4)
  U->>U: requireAdmin, zod, rate limit
  U->>T: prepare items
  T->>R: upload JPEG and small WebP
  T->>G: saveGalleryItems
  G->>G: dedupe, invalidate cache, mirror to R2
  U-->>A: results and errors
  A->>A: toast, refresh gallery
```

Key rules: duplicate detection uses `thumbnailDedupe.ts` and `deleted.json`. A deleted image stays deleted. If R2 is not configured, the item keeps its external URL.

## 3. Edit metadata

`ThumbnailModal` or `/admin` -> `POST /api/thumbnails/update` -> admin check -> find by id or image URL -> merge allowed fields -> write `thumbnails.json` -> mirror -> invalidate cache -> React Query refetch.

## 4. Delete

`DeleteConfirmModal` -> `POST /api/thumbnails/delete` -> admin check -> remove from `thumbnails.json` -> record keys in `deleted.json` -> delete the R2 object -> invalidate cache. Board id lists are not rewritten.

## 5. Boards

`ThumbnailCard` or `AddModal` -> `saveCollection` in `storage.ts` (optimistic local update) -> `POST /api/boards` -> user check -> `boardsService` writes per-user file and R2 -> response -> local state and React Query refresh. `GET /api/boards/items` resolves ids to items for the drawer.

## 6. Profile

Settings, Account -> `POST /api/profile` -> user check -> small photo is stored as a data URL up to 2 MB of characters, larger images rejected -> write per-user profile and R2 -> update the cached header profile.

## 7. Pinterest sync

```mermaid
flowchart LR
  Hook[usePinterest interval check] --> Plan[POST sync mode=plan]
  Plan --> Step[POST sync mode=step per board page]
  Step --> Complete[POST sync mode=complete]
  Complete --> Cache[IndexedDB snapshot + server state]
  Cache --> UI[PinterestGallery]
```

Pins are read-only. "Move to thumbnails" sends selected pins to the normal upload path (admin only).

## 8. MCP tool call

AI client -> `/api/mcp` -> resolve credential (OAuth token, API key, or public read-only) -> permission check -> rate limit -> tool handler in `mcpServer.ts` -> `galleryService` or `boardsService` -> JSON result plus optional widget HTML and signed image links -> audit log entry.

## Data transformation points

| Point | What changes |
| --- | --- |
| URL parsing (`extractorsService`) | Link to video id, thumbnail URL, channel data |
| Image pipeline (`thumbnailUploadService`, `imageOptimizer`) | Original -> JPEG (quality 82) and small WebP (400 px, quality 75); captures width and height |
| Colour extraction (`colorExtract`, `colorFamilies`) | Pixels -> hex list -> colour family |
| Dedupe (`thumbnailDedupe`) | Item -> fingerprint keys |
| Sort and facets (`galleryService`) | List -> filtered, sorted page and facet counts |

## Validation and error recovery

- Zod validates every route input. Invalid input returns 400 with a field message.
- Unknown runtime errors go through `safeErrorResponse` and a security log, never a stack trace to the client.
- Client writes are optimistic where the UI needs speed (delete, board add); a failure reverts or shows a toast.
- Missing store files read as empty, not as errors.
