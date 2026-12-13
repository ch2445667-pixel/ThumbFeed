# Components

Last verified: 2026-12-13 (`Verified from source code`)

All components are under `src/components/`. Most are client components.

## Shared shell

### AppSidebar (`AppSidebar.tsx`, ~1350 lines)

Purpose: main navigation, boards list, categories, settings drawer, account panel.

Inputs: `user`, `isAdmin`, board list, active board id, category list, sign-in and sign-out handlers, `onOpenMoodboard`, `onAddCategory`, `onRemoveCategory`.

Internal state: settings tab (`glass`, `account`, `pinterest`, `mcp`), profile edit fields, delete-account confirmation and error, category modal.

Side effects: calls `/api/profile` for the profile, `deleteCurrentUserAccount()` for account deletion, `localStorage` for the cached profile (`thumbfeed_custom_profile`).

Risk if changed: affects every page (fixed shell), both auth states, and the delete-account flow.

### AppHeader (`AppHeader.tsx`, ~318 lines)

Purpose: search field, filter toggle, column zoom, view mode, shuffle, add button.

Inputs: `columns`, `onColumnsChange`, `showCardInfo`, filter handlers, `onOpenAdd`, `isAdmin`, view mode.

Behavior: `Ctrl/Cmd + K` focuses search. Zoom clamps 2 to 6. Slider value is inverted (8 - value).

### FilterPillBar (`FilterPillBar.tsx`, ~366 lines)

Purpose: niche, style, and colour pills with counts.

Inputs: facets, current filter state, change handlers. Closes on `Escape`. Clickable pills handle `Enter` and `Space`.

### GlassBackdrop (`GlassBackdrop.tsx`)

Purpose: animated background layers behind content. Reads appearance settings.

### InitialLoader (`InitialLoader.tsx`)

Purpose: first-load screen while auth and gallery resolve.

## Gallery

### VirtualizedGalleryGrid (`VirtualizedGalleryGrid.tsx`)

Purpose: masonry columns, windowing, scroll restore, infinite scroll.

Inputs: items, columns, render function, loader state, scroll key.

Behavior: measures container width, computes column count, restores scroll from `sessionStorage` under a prefix constant. Scroll tracking caches the container offset and updates the render window in 120 px steps, so a scroll frame does no layout read and no storage write.

Risk: it renders every tile. A slow child makes the whole wall feel slow.

### ThumbnailCard (`ThumbnailCard.tsx`, ~507 lines)

Purpose: one gallery tile.

Inputs: `item`, `showCardInfo`, `onOpen`, `onDelete`, `onCollectionsChange`, `onSignIn`.

Behavior: uses `thumbSmallUrl` if present, else `imageUrl`. Reserves the box with `width` and `height` to prevent jumps. Hover actions: save to board, delete. Keyboard: `Enter` and `Space` open, `Escape` closes the save popover.

### ThumbnailModal (`ThumbnailModal.tsx`, ~542 lines)

Purpose: detail view.

Shows: big image, title, creator, views, niche, styles, tags, colours, OCR text, notes. Actions: copy colour, download JPG or PNG, open source, edit, delete, close on `Escape`.

### MoodboardDrawer (`MoodboardDrawer.tsx`)

Purpose: view one board, remove items, export JSON via a download anchor.

## Add and storage

### AddModal (`AddModal.tsx`, ~3480 lines)

Purpose: the whole ingest flow.

Tabs: `upload`, `youtube`, `pinterest`. Media kind: thumbnail or poster. Holds queued images, categories, board selection, R2 status, progress, errors.

Behavior notes: client-side image optimization and chunked upload with `CHUNK_SIZE = 4`. `Ctrl/Cmd + Enter` submits text fields. `Escape` closes.

Risk: largest component. Changes here can break upload, editing, boards, and R2 in one go. Prefer edits in `thumbnailUploadService.ts` when the logic can move there.

### CloudflareStorageModal (`CloudflareStorageModal.tsx`)

Purpose: R2 credential form, connection test, inline help.

### DeleteConfirmModal (`DeleteConfirmModal.tsx`)

Purpose: generic destructive confirmation. `Escape` closes.

## MCP

### McpSettingsPanel (`McpSettingsPanel.tsx`, ~2360 lines)

Sub-tabs: OAuth, API Keys, CLI and Test, Tools, Activity.

Shows: global toggles, key list with reveal and revoke, client list, grants, connection snippets for ChatGPT, Claude, Freebuff, OpenCode, Claude Code, Cursor, Windsurf/VS Code/n8n, Gemini CLI, Codex, HTTP/curl, audit log with filters.

Risk: hundreds of settings interactions. Follow existing fetch and error patterns.

### OAuth consent page (`src/app/oauth/authorize/page.tsx`)

Purpose: show client name, scopes, and permissions, then approve or deny. Loads details from `/api/oauth/authorize/inspect`, posts to `/api/oauth/authorize/decision`.

## Pinterest

| Component | Purpose |
| --- | --- |
| `PinterestWorkspace.tsx` | Tab shell and view switching |
| `PinterestToolbar.tsx` | Search (`Ctrl/Cmd+K`), layout toggle, columns, selection mode, sync now, board management |
| `PinterestGallery.tsx` | Pin grid, keyboard activation of pins |
| `PinterestPinModal.tsx` | Pin detail, `Escape` closes |
| `PinterestBoardModal.tsx` | Board selection with save state |
| `PinterestConnectOptions.tsx` | OAuth connect or token paste |
| `PinterestSettingsPanel.tsx` | Auto sync, interval, layout, defaults, disconnect |

## Small shared pieces

- `buttons/slate-chip-switch.tsx`: switch control used in settings.
- `icons/AppIcons.tsx`, `icons/AppLogo.tsx`, `icons/PinterestIcon.tsx`: SVG icons. Changing these affects the whole UI.

## How to change a component safely

1. Search for its name to find all call sites.
2. Keep the prop names, or update every caller in the same change.
3. Check both signed-out and admin states.
4. Check mobile width and desktop width.
5. Follow the tokens in [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
