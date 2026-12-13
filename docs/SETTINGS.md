# Settings

Last verified: 2026-12-13 (`Verified from source code`)

Never put real credentials, tokens, or admin email addresses in this file. Values below are defaults, not production values.

## Master table

| Setting | Key | Default | Range or options | Stored in | Scope | Applies |
| --- | --- | --- | --- | --- | --- | --- |
| Gallery columns | `thumbfeed_columns` | 4 | 2 to 6 | localStorage | Browser | Immediately |
| Card info on tiles | `thumbfeed_show_card_info` | off | on/off | localStorage | Browser | Immediately |
| Sidebar collapsed | `thumbfeed_sidebar_collapsed` | off | on/off | localStorage | Browser | Immediately |
| Active categories | `thumbfeed_active_categories_v2` | 21 defaults | list | localStorage | Browser | Immediately |
| Glass style | `style` in `thumbfeed_appearance_v3` | `liquid` | liquid, clear, frosted, smoked, prism | localStorage | Browser | Immediately |
| Glass blur | `glassBlur` | 24 | 0 to 48 | localStorage | Browser | Immediately |
| Glass opacity | `glassOpacity` | 42 | 0 to 100 | localStorage | Browser | Immediately |
| Top glow | `topGlow` | 65 | 0 to 100 | localStorage | Browser | Immediately |
| Button glow | `buttonGlow` | 65 | 0 to 100 | localStorage | Browser | Immediately |
| Background blur | `bgBlur` | 0 | 0 to 32 | localStorage | Browser | Immediately |
| Background dim | `bgDim` | 8 | 0 to 80 | localStorage | Browser | Immediately |
| Wallpaper | `wallpaperPreset` | `electric-wave` | 9 presets | localStorage | Browser | Immediately |
| Custom background | `customBgImage` | empty | URL or `idb://custom-bg` | localStorage plus IndexedDB | Browser | Immediately |
| Performance mode | `performanceMode` | false | on/off | localStorage | Browser | Immediately |
| Pinterest auto sync | `autoSyncEnabled` | true | on/off | Server `data/pinterest/users/<uid>.json` | Per user | Next check |
| Pinterest interval | `syncInterval` | `24h` | 15m, 30m, 1h, 6h, 12h, 24h, manual | Server, per user | Per user | Next check |
| Pinterest layout | `layout` | `masonry` | grid, masonry | Server and localStorage `thumbfeed_pinterest_layout` | Per user | Immediately |
| Pinterest columns | `columns` | 4 | 2 to 6 | Server and localStorage `thumbfeed_pinterest_columns` | Per user | Immediately |
| MCP enabled | `enabled` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| MCP public read-only | `allowPublicReadOnly` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| MCP rate limit | `defaultRateLimitPerMin` | 90 | 10 to 600 | `data/mcp/settings.json` | Global | Next request |
| MCP original image URLs | `allowOriginalImageUrls` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| MCP OAuth | `oauthEnabled` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| MCP dynamic registration | `oauthAllowDynamicRegistration` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| MCP client metadata docs | `oauthAllowCimd` | true | on/off | `data/mcp/settings.json` | Global | Next request |
| Theme | `thumbfeed_theme` | dark | light, dark | localStorage | Browser | `theme.ts` exists, but the root layout hard-codes `dark` (Unverified wiring) |

## Appearance settings detail

Managed by `src/lib/appearance.ts` and `src/lib/appearanceContext.tsx`. Storage key: `thumbfeed_appearance_v3`. A legacy key is read once and migrated. Values are clamped on read, so a bad value falls back to the default.

When you pick a glass style, the preset also changes glass blur, opacity, and dim to that preset's defaults. After that, the sliders override the preset.

The `liquid` style also shows a live GPU glass preview under the preset grid. It is not a saved setting: it reads the current background image and the Glass Blur slider, and it is hidden in Performance Mode.

Custom background: a URL goes in `customBgImage`. An uploaded file is compressed and stored in IndexedDB under database `thumbfeed_media_db`, store `backgrounds`, and the setting holds the sentinel `idb://custom-bg`.

Changes save through a short debounce. A reset restores `DEFAULT_APPEARANCE`.

Affects: every surface because tokens drive the CSS variables. See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).

## Display and layout settings

- Columns: set by the header zoom buttons or the slider. Saved on change, restored on load, clamped to 2 to 6.
- Card info: shows title and creator under each tile.
- Sidebar collapsed: desktop rail mode. Mobile open/close is separate and not persisted.

These are browser-only. They do not follow the user to another device.

## Pinterest settings

UI: Settings drawer, Pinterest tab (`src/components/pinterest/PinterestSettingsPanel.tsx`).

- Auto sync: when on, `usePinterest` checks the interval and runs a sync. When off, the user presses Sync Now.
- Interval: `manual` means no timer.
- Layout and columns: also mirrored in localStorage for fast first paint.
- Boards selection: stored per user in the server state, up to 250 ids.

Validation: `PATCH /api/pinterest/preferences` with zod enums and columns 2 to 6.

## MCP settings

UI: Settings drawer, MCP tab (`src/components/McpSettingsPanel.tsx`). API: `GET/PATCH /api/mcp-settings`.

- `enabled`: master switch. When off, MCP requests are refused.
- `allowPublicReadOnly`: lets read-only tools work without a key. Confirm the exact tool set in `mcpServer.ts` before you rely on it.
- `defaultRateLimitPerMin`: per-key default rate limit. The API accepts 10 to 600.
- `allowOriginalImageUrls`: whether tools may return the original stored URL instead of a signed preview URL.
- `oauthEnabled`, `oauthAllowDynamicRegistration`, `oauthAllowCimd`: controls for the OAuth 2.1 flows.

Changes need no restart. Toggle changes take effect on the next request.

## Hard-coded limits (not user settings)

| Limit | Value | File |
| --- | --- | --- |
| Gallery page size | 36 default, 100 max | `src/app/api/gallery/route.ts` |
| Client upload size | 15 MB | `src/lib/thumbnailUploadService.ts` |
| MCP upload size | 10 MB | `src/lib/thumbnailUploadService.ts` |
| Upload batch | 100 items | `src/lib/thumbnailUploadService.ts` |
| Thumbnail longest side | 1280 px | `src/lib/thumbnailUploadService.ts` |
| Poster longest side | 1000 px | `src/lib/thumbnailUploadService.ts` |
| Small WebP width | 400 px | `src/lib/thumbnailUploadService.ts` |
| Gallery server cache | 60 s | `src/lib/galleryService.ts` |
| Client gallery cache | 10 min | `src/lib/galleryClientCache.ts` |
| MCP access token | 1 h | `src/lib/mcpOAuthTokens.ts` |
| MCP refresh token | 30 days | `src/lib/mcpOAuthStore.ts` |
| MCP auth code | 5 min | `src/lib/mcpOAuthStore.ts` |
| Audit log | 500 entries, 30 days | `src/lib/mcpStore.ts` |
| Board size | 2000 ids | `src/lib/boardsService.ts` |
| Category length | 60 chars | `src/app/api/categories/route.ts` |

## Environment variables

These are not UI settings. See [ENVIRONMENT.md](ENVIRONMENT.md).
