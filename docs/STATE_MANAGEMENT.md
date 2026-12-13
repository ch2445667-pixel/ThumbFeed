# State management

Last verified: 2026-12-13 (`Verified from source code`)

## Layers

| Layer | Tool | Where |
| --- | --- | --- |
| Auth | React context | `src/lib/authContext.tsx` |
| Appearance | React context | `src/lib/appearanceContext.tsx` |
| Server cache | TanStack React Query 5 | `src/lib/QueryProvider.tsx`, queries in `useGallery.ts`, `usePinterest.ts` |
| Page state | `useState` in the page shell | `src/app/page.tsx` |
| Component state | local `useState` | each modal and panel |

No Redux, Zustand, Jotai, or MobX.

## Providers in order

`AuthProvider` -> `QueryProvider` -> `AppearanceProvider` -> page (`src/app/layout.tsx`).

## Auth context

Exposes `user`, `isAdmin`, `loading`, `signingIn`, `signIn`, `signOut`, `getIdToken`, `error`, `clearError`. Every protected fetch depends on it, so a change here affects the whole app.

## Appearance context

- Holds `AppearanceSettings` and writes CSS variables to `document.documentElement`.
- Loads from `localStorage` `thumbfeed_appearance_v3`, with migration from a legacy key.
- Debounces persistence.
- Moves an old base64 custom background into IndexedDB once.
- Exposes `updateSettings`, `selectGlassStyle`, `resetAppearance`.

## React Query

Defaults in `QueryProvider.tsx`: `refetchOnWindowFocus: false`, `refetchOnReconnect: false`, `retry: 2`. One browser client is reused.

| Query key | Stale time | GC time | File |
| --- | --- | --- | --- |
| `['gallery', key]` | 5 min | 15 min | `useGallery.ts` |
| `['gallery-facets', section]` | 10 min | 30 min | `useGallery.ts` |
| `['board-items', boardId, idsSignature]` | 2 min | 10 min | `useGallery.ts` |

Mutations invalidate `gallery`, `gallery-facets`, and `board-items` after a save or delete.

## Page shell state (`src/app/page.tsx`)

Holds sidebar open and collapsed, columns, card info, shuffle seed, active section (`thumbnail` or `pinterest`), filters, collections and active board, category list, selected item, item to delete, toast text, add modal open, board modal open, settings nonce, pending Pinterest move items.

Filter state shape: `{ searchQuery, selectedNiche, selectedStyles, selectedColors, selectedEmotion, sortBy }`. Search is debounced 300 ms.

## Browser persistence

| Key | Owner | Contents |
| --- | --- | --- |
| `thumbfeed_columns` | `page.tsx` | Column count |
| `thumbfeed_show_card_info` | `page.tsx` | Card info flag |
| `thumbfeed_sidebar_collapsed` | `page.tsx` | Sidebar rail flag |
| `thumbfeed_appearance_v3` | `appearance.ts` | Appearance object |
| `thumbfeed_active_categories_v2` | `categories.ts` | Category list |
| `thumbfeed_theme` | `theme.ts` | Theme mode (control `Unverified`) |
| `thumbfeed_pinterest_layout` | `usePinterest.ts` | Pin layout |
| `thumbfeed_pinterest_columns` | `usePinterest.ts` | Pinterest column count |
| `thumbfeed_custom_profile` | `AppSidebar.tsx` | Cached name and avatar |
| `thumbvault_thumbnails_v2000` | `storage.ts` | Legacy thumbnail cache |
| `thumbvault_user_imported_v2000` | `storage.ts` | User imported items |
| `thumbvault_collections_v2000` | `storage.ts` | Legacy board cache |
| `thumbvault_permanently_deleted_keys_v2` | `storage.ts` | Deleted key guard |
| `thumbvault_yt_metadata_cache_v2` | `youtubeMetadataCache.ts` | YouTube metadata |
| `thumbfeed_posters_v2` | `storage.ts` | Legacy posters |
| `sessionStorage` keys with prefix `thumbfeed_scroll_v1:` | `VirtualizedGalleryGrid.tsx` | Scroll restore per section |

## IndexedDB

| Database | Store | Contents | File |
| --- | --- | --- | --- |
| `thumbfeed_client_cache_v1` | `responses` | Cached gallery responses, 10 min TTL, 16 entries | `galleryClientCache.ts` |
| `thumbfeed_media_db` | `backgrounds` | Custom background image blob | `bgStorage.ts` |
| `thumbfeed_pinterest_client_cache_v1` | `user_pinterest_state` | Pinterest board snapshots, 24 h max age | `pinterestClientCache.ts` |

## Server state (single process)

- `galleryService` keeps the thumbnail list and query cache in memory for 60 s, up to 64 query entries, invalidated on write.
- `mcpStore` and `mcpOAuthStore` cache their files for 10 s.
- `pinterestStore` caches per-user state for 30 s and the session for 1 h.
- `rateLimit.ts` keeps buckets in memory and flushes to disk.

## Change impact

- Changing the appearance storage key resets every user's look unless a migration is added.
- Changing a storage key in `storage.ts` orphans saved legacy data.
- Changing a query key without updating invalidations leaves stale UI.
- Adding a field to `ThumbnailItem` needs a safe default for old records.
