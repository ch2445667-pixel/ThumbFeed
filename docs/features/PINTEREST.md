# Feature F-09: Pinterest workspace

Status: Active
Last verified: 2026-12-13 (`Verified from source code`)

## Purpose

Bring a user's Pinterest boards and pins into ThumbFeed for reference, and let an admin move selected pins into the ThumbFeed gallery.

## Access

Any signed-in user can connect and sync. Moving pins to thumbnails needs admin.

## Entry points

| Thing | Location |
| --- | --- |
| Tab shell | `src/app/page.tsx`, section `pinterest` |
| Workspace and grid | `src/components/pinterest/PinterestWorkspace.tsx`, `PinterestGallery.tsx` |
| Toolbar | `src/components/pinterest/PinterestToolbar.tsx` |
| Pin detail | `src/components/pinterest/PinterestPinModal.tsx` |
| Board picker | `src/components/pinterest/PinterestBoardModal.tsx` |
| Connect options | `src/components/pinterest/PinterestConnectOptions.tsx` |
| Settings | `src/components/pinterest/PinterestSettingsPanel.tsx` |
| Client and state | `src/lib/pinterestClient.ts`, `pinterestStore.ts`, `pinterestRequest.ts`, `usePinterest.ts` |

## Connection methods

1. OAuth. Admin saves app id and secret with `POST /api/pinterest/config`. The user opens `/api/pinterest/oauth/url`, approves on Pinterest, and lands on `/api/pinterest/oauth/callback`. If the popup cannot finish, the user can paste the callback URL into `POST /api/pinterest/oauth/complete`.
2. Access token. The user pastes a token into `POST /api/pinterest/connect-token`. An environment choice of `auto`, `production`, or `sandbox` is allowed.

Tokens are encrypted at rest. The key comes from `PINTEREST_TOKEN_SECRET` or the local key file `data/pinterest/encryption-key.json`.

## Sync flow

1. `usePinterest` checks `autoSyncEnabled` and `syncInterval` (15m, 30m, 1h, 6h, 12h, 24h, manual).
2. `POST /api/pinterest/sync` with `mode: 'plan'` returns the boards and pages to do.
3. Repeated `mode: 'step'` calls fetch one page for one board. Concurrency is 2.
4. `mode: 'complete'` stores the result, a partial error if any, and the next sync time.
5. Pins cache in IndexedDB (`thumbfeed_pinterest_client_cache_v1`) and in the server user state.

Limit: a sync step accepts a page number from 1 to 200. Board selection accepts up to 250 ids.

## Preferences

`PATCH /api/pinterest/preferences`: `autoSyncEnabled`, `syncInterval`, `layout` (`grid` or `masonry`), `columns` (2 to 6). Layout and columns also live in localStorage for fast paint.

## UI actions

- Search pins (`Ctrl/Cmd + K`).
- Switch grid or masonry.
- Change columns.
- Enter selection mode, then move selected pins to thumbnails (admin).
- Sync now.
- Manage selected boards.
- Disconnect.

## Rate limits

Pinterest returns rate limit headers. `pinterestStore.ts` records `limit`, `remaining`, `resetSeconds`, and an estimated daily request count. The UI shows this. Sync backs off when the limit is low (`Verified from source code` for tracking; exact backoff `Unverified`).

## Errors

- Not connected: the tab shows a connect prompt.
- Token expired: reconnect needed.
- Partial sync: status `partial` with a message.
- Media blocked: images load through `/api/pinterest/media` with signed params.

## Risks if changed

- Changing the encryption key path or secret breaks stored tokens.
- Changing sync state shape can force a full resync.
- Moving pins to thumbnails goes through the normal upload service, so dedupe and R2 rules apply.

## Testing

Connect with a test account, sync one small board, reload, check cache, then disconnect. Check that a non-admin cannot move pins. See [../TESTING.md](../TESTING.md).
