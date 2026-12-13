# Pages and navigation

Last verified: 2026-12-13 (`Verified from source code`)

## Page list

| Page | Route | Access | Main components | Actions |
| --- | --- | --- | --- | --- |
| Home (Gallery) | `/` | Public | `AppSidebar`, `AppHeader`, `FilterPillBar`, `VirtualizedGalleryGrid`, `ThumbnailCard`, `ThumbnailModal`, `MoodboardDrawer`, `AddModal` (admin) | Browse, filter, search, open, save to board, download, export board, add (admin), delete (admin) |
| Home (Pinterest tab) | `/` with section `pinterest` | Public shell, Pinterest data needs sign-in | `PinterestWorkspace`, `PinterestToolbar`, `PinterestGallery`, `PinterestPinModal` | Connect, pick boards, sync, search, select, move to thumbnails (admin) |
| Admin | `/admin` | Admin only | Inline form | Paste URL, preview, upload, edit fields, save to R2, delete |
| About | `/about` | Public | Static | Read, link home |
| Privacy | `/privacy` | Public | Static | Read |
| Terms | `/terms` | Public | Static | Read |
| Extension guide | `/extension-guide` | Public | Static icon grid | Read steps, link home |
| Pinterest guide | `/pinterest-guide` | Public | Static icon grid | Read steps, link home |
| OAuth consent | `/oauth/authorize` | Signed-in user | Consent form | Approve or deny an MCP client |

Error pages: `src/app/error.tsx` (segment error) and `src/app/global-error.tsx` (root error). Both use a `sessionStorage` guard so a looping error does not refresh forever.

## Overlays and modals (not routes)

| Overlay | Trigger | Files |
| --- | --- | --- |
| Thumbnail detail | Click a card or `?item=<id>` deep link | `ThumbnailModal.tsx` |
| Add thumbnails | Header add button (admin) | `AddModal.tsx` |
| Boards drawer | Sidebar "Moodboard" action | `MoodboardDrawer.tsx` |
| Settings drawer | Sidebar gear | `AppSidebar.tsx` with `AppearanceSettingsPanel`, `McpSettingsPanel`, `PinterestSettingsPanel` |
| R2 setup | Add modal (admin) | `CloudflareStorageModal.tsx` |
| Delete confirm | Delete action | `DeleteConfirmModal.tsx` |
| Filter pill popover | Filter control in header | `FilterPillBar.tsx` |
| Board picker | Save to board | Part of `AddModal.tsx` and `ThumbnailCard.tsx` |
| Pinterest board picker | Pinterest toolbar | `PinterestBoardModal.tsx` |
| Profile edit | Settings, Account tab | `AppSidebar.tsx` |

## Navigation structure

```mermaid
flowchart LR
  Sidebar -->|Thumbnail| Gallery[/]
  Sidebar -->|Pinterest| Pin[Pinterest tab]
  Sidebar -->|Settings| SettingsDrawer[Settings drawer]
  Sidebar -->|Board| Drawer[Boards drawer]
  Header -->|Add| AddModal
  Card --> Detail
  Detail --> SourceLink[External source]
  Admin[/admin] --> Gallery
```

Desktop: fixed left sidebar (collapsible rail) and a top header. Main content scrolls under the header.

Mobile: sidebar becomes a drawer behind a menu button. The header controls collapse to the most important ones. The grid uses fewer columns.

## Deep links

- `?item=<thumbnailId>` opens that thumbnail in the modal on load.
- `?section=pinterest` opens the Pinterest tab.

Both are read in `src/app/page.tsx` on first mount.

## Loading and error behavior by page

| Page | Loading | Error |
| --- | --- | --- |
| Home | `InitialLoader` on first paint, skeleton cards while paging | Toast, previous list stays |
| Board items | Spinner in drawer | Inline message |
| Admin | Button spinner | Inline red text |
| Pinterest | Toolbar progress and status | Inline error with retry |
| MCP settings | Section spinner | Inline error |
| Static pages | None needed | Error boundary |

## Access rules in the UI

- Signed-out: Add button, delete, edit, categories write, boards, profile, Pinterest settings, MCP panels are hidden or ask for sign-in.
- Signed-in non-admin: Add and destructive controls are hidden.
- Admin: all controls show.

Server-side checks always repeat this. UI hiding is not security. See [AUTHENTICATION.md](AUTHENTICATION.md).
