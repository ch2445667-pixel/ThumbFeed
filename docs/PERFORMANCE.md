# Performance

Last verified: 2026-12-13 (`Verified from source code`)

No performance measurements exist in the repository. Everything below describes code that is present. It does not claim a measured speedup.

## Implemented optimizations (verified in code)

| Area | What the code does | File |
| --- | --- | --- |
| Grid rendering | Virtualized masonry, only visible tiles mount | `VirtualizedGalleryGrid.tsx` |
| Scroll pipeline | Container offset cached; window updates in 120 px / 200 px steps; no layout read and no `sessionStorage` write per frame | `VirtualizedGalleryGrid.tsx`, `pinterest/PinterestGallery.tsx` |
| Scroll containers | One scroll area per section (`feed-scroll`), `overscroll-behavior: contain`, stable scrollbar gutter | `globals.css`, `page.tsx`, `pinterest/PinterestWorkspace.tsx` |
| Image size | 400 px WebP variant for the wall; full image only in the modal | `thumbnailUploadService.ts`, `ThumbnailCard.tsx` |
| Layout stability | Tiles reserve `width` and `height` before load, fewer layout shifts | `ThumbnailCard.tsx`, types |
| Paging | 36 items per page, cursor based | `api/gallery/route.ts`, `useGallery.ts` |
| HTTP caching | ETag and 15 s fresh window with stale-while-revalidate | `api/gallery/route.ts` |
| Server memory cache | 60 s gallery cache, invalidated on write | `galleryService.ts` |
| Client cache | React Query stale times plus IndexedDB response cache | `useGallery.ts`, `galleryClientCache.ts` |
| Request discipline | `refetchOnWindowFocus: false`, `refetchOnReconnect: false` | `QueryProvider.tsx` |
| Search | 300 ms debounce | `page.tsx` |
| Code splitting | `next/dynamic` for modals, drawer, Pinterest workspace | `page.tsx` |
| Uploads | Browser-side downscale, batch chunks of 4 | `imageOptimizer.ts`, `AddModal.tsx` |
| Images on server | `sharp` resize and WebP, immutable cache for small variants | `api/media/[...key]/route.ts` |
| Auth | Google certs cached, cert fetch reused | `serverAuth.ts` |
| Rate limits | In-memory buckets with debounced disk flush | `rateLimit.ts` |
| R2 | List and JSON mirror only when needed, with 60 s throttle for Pinterest usage | `r2.ts`, `pinterestStore.ts` |

## Known bottlenecks (from code structure, not measured)

1. Gallery filtering and sorting happens in memory over the full item list on each uncached query. Cost grows with the library size (`galleryService.queryGalleryPage`).
2. `data/thumbnails.json` is read and parsed as one file. A large library means a large parse (`galleryService`).
3. `src/app/page.tsx` holds a lot of state, so many filter changes re-render the shell. Memoized callbacks help, not proven.
4. `AddModal.tsx` is about 3500 lines and ships as a large client chunk. It is lazy-loaded, but the chunk is big.
5. `McpSettingsPanel.tsx` is about 2400 lines. Same point.
6. Pinterest sync runs in the browser, in pages of up to 200 per board, concurrency 2. A large account takes many requests.
7. Every tile can request the media route. If a public R2 URL is not set, each image passes through the Next server, so server CPU matters.

## Potential improvements (not approved, not done)

- Build an index or paginate on disk when the item count grows.
- Cache facet counts longer.
- Precompute colour families at upload time instead of on read.
- Add `loading="lazy"` audit and `sizes` attributes if not already complete.
- Measure with real data before changing anything.

## How to check performance after a change

1. Build with `npm run build`.
2. Use the browser network panel. Compare gallery request count and bytes for one scroll.
3. Check that page 2 has no duplicate ids.
4. Check the grid does not jump while images load.
5. On `/admin`, confirm upload time and image size for one file.

Do not claim a speedup without before and after numbers.

## Sensitive files

`src/lib/galleryService.ts`, `src/components/VirtualizedGalleryGrid.tsx`, `src/components/ThumbnailCard.tsx`, `src/app/api/gallery/route.ts`, `src/app/api/media/[...key]/route.ts`.
