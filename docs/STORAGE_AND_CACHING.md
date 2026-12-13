# Storage and caching

Last verified: 2026-12-13 (`Verified from source code`)

## Where data lives

| Data | Primary | Copy or fallback |
| --- | --- | --- |
| Thumbnail metadata | `data/thumbnails.json` | R2 `_app_data/thumbnails.json` |
| Boards | `data/users/<uid>/boards.json` | R2 `_app_data/users/<uid>/boards.json` |
| Categories | `data/categories.json` | R2 |
| Profile | `data/users/<uid>/profile.json` | R2 |
| Deleted keys | `data/deleted.json` | R2 |
| Trash | `data/trash.json` | R2 |
| MCP state | `data/mcp/*` | R2 `_app_data/mcp/*` |
| Pinterest | `data/pinterest/*` | R2 for credentials |
| Rate limits | `data/rate-limits.json` | none |
| Images | Cloudflare R2 | Remote source URL if R2 is off |

## Image workflow

Upload: browser may downscale first (`imageOptimizer.ts`). Server decodes with `sharp`, fixes orientation, resizes to fit 1280 px (thumbnail) or 1000 px (poster), encodes JPEG quality 82, makes a 400 px WebP at quality 75, records width and height, uploads both to R2, and saves the item with `imageUrl`, `thumbSmallUrl`, `width`, `height`.

Serve: `/api/media/[...key]` looks up the key in an allowlist built from stored items plus list results. It can resize when `w` is given and convert formats. GIF is passed through. Signed URLs (`mcp_sig`, `exp`) are required for MCP previews and widths are bounded.

Cache headers: small variants and immutable content get one year with `immutable`. Transformed previews get `max-age=300`. Non-cacheable auth failures get `no-store`.

## HTTP caching

- Gallery: `ETag` plus `Cache-Control: public, max-age=15, stale-while-revalidate=60`. A matching `If-None-Match` returns 304.
- Categories: response headers set in the route (short cache).
- Media: see above.

## Server memory caches

| Cache | TTL | Size | File |
| --- | --- | --- | --- |
| Gallery items and query pages | 60 s, cleared on write | 64 query entries | `galleryService.ts` |
| MCP settings, keys, logs | 10 s | n/a | `mcpStore.ts` |
| MCP OAuth stores and client metadata | 10 s; CIMD and JWKS 5 min | fixed caps | `mcpOAuthStore.ts` |
| Pinterest user state | 30 s | 25 users | `pinterestStore.ts` |
| Google certs | `Cache-Control` max-age, default 300 s | bounded | `serverAuth.ts` |

## Browser caches

| Cache | TTL | Limit |
| --- | --- | --- |
| IndexedDB gallery responses | 10 min | 16 entries |
| IndexedDB Pinterest state | 24 h | per user |
| React Query gallery | stale 5 min, GC 15 min | n/a |
| React Query facets | stale 10 min, GC 30 min | n/a |
| YouTube metadata `localStorage` | n/a | 800 entries |

## Cache invalidation

- Any gallery write calls `invalidateGalleryCache()` and client mutations invalidate React Query keys.
- Rate limit buckets are pruned every 15 s.
- Audit log drops entries older than 30 days and keeps the newest 500.
- MCP auth codes expire in 5 minutes. Expired codes are pruned.

## Upload and download flows

Upload: see image workflow. Batch limit 100. Concurrency 4 in the client chunk loop.

Download: `ThumbnailModal` fetches the image, draws it to a canvas, and downloads JPG or PNG using an anchor with a `download` attribute. Board export downloads JSON.

## Duplicate prevention

`thumbnailDedupe.ts` builds keys from the image URL, a normalized base URL, `imageHash`, and id. Generic thumbnail hosts are treated carefully so different videos on the same host are not merged. `deleted.json` blocks re-adding a deleted item.

## Cleanup

- On delete, the R2 object and the small variant are removed.
- Trash items remain until restored.
- Account deletion removes the user's folder and R2 files. Gallery items stay.
- No automatic image garbage collector exists. Orphaned objects would need a script.

## Offline behavior

There is no service worker and no offline mode. The app needs the network for data. Cached React Query and IndexedDB data can show briefly while a request fails, but this is not supported offline behavior.

## Unverified

- The size limits of the R2 bucket and the CDN behavior in front of it.
- Whether production sets `R2_PUBLIC_URL` (public host) or serves every image through `/api/media`.
