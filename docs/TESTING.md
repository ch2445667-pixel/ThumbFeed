# Testing

Last verified: 2026-12-13 (`Verified from source code`)

No test run was done in this documentation task. Nothing below claims a pass.

## Existing automated tests

The files use `node:test` and `node:assert/strict`. There is no Jest or Vitest config, and no `test` script in `package.json`.

| File | Covers |
| --- | --- |
| `src/lib/appearance.test.ts` | Defaults, clamping, migration, presets |
| `src/lib/formatViews.test.ts` | View count formatting |
| `src/lib/mcpGallery.test.ts` | MCP gallery tool behavior |
| `src/lib/mcpOAuth.test.ts` | OAuth scope and token logic |
| `src/lib/pinterest.test.ts` | Pinterest parsing and sync helpers |
| `src/lib/rateLimit.test.ts` | Bucket limits and reset |
| `src/lib/serverAuth.test.ts` | Token and auth helpers |
| `src/lib/ssrfFetch.test.ts` | Private address blocking |
| `src/lib/thumbnailDedupe.test.ts` | Dedupe keys |
| `src/lib/urlSafety.test.ts` | URL checks |
| `firestore.rules.test.ts` | Rules file against `security_spec.md` and the dirty-dozen payloads |

How to run them: `Unverified`. The files are TypeScript. They likely need a TS loader such as `tsx` or `node --experimental-strip-types`. Try `node --test --experimental-strip-types "src/lib/*.test.ts"` on Node 22+ and record the result. `firestore.rules.test.ts` may need Node 20+ and only reads local files, so it should run without Firebase.

Do not add a test framework without approval. Prefer the existing `node:test` style.

## Manual testing

Before you call a change done, run the checks for the area you touched.

### Gallery (F-01)

- [ ] `/` loads signed out and shows thumbnails.
- [ ] Search narrows results and clears correctly.
- [ ] Niche, style, and colour filters combine and reset.
- [ ] Sort latest, popular, random; shuffle gives a new order.
- [ ] Infinite scroll loads page 2 with no duplicate ids.
- [ ] Column zoom stays within 2 to 6 and survives reload.
- [ ] Empty result shows the empty state, not an error.
- [ ] Rate limit error shows a readable message.

### Detail modal (F-02)

- [ ] Open from a card; `Escape` closes.
- [ ] Copy colour works.
- [ ] Download JPG and PNG both save a file.
- [ ] Source link opens the right URL.
- [ ] Admin sees edit and delete; visitor does not.

### Boards (F-03)

- [ ] Signed out, saving asks for sign-in.
- [ ] Create, rename, delete a board.
- [ ] Add and remove a thumbnail.
- [ ] Export JSON has the expected items.
- [ ] Reload keeps the board.
- [ ] Another user cannot see the board.

### Add and edit (F-04, F-05)

- [ ] Upload one image with R2 on: image appears, sizes are recorded.
- [ ] Upload with R2 off: warning shows, item still saves with the remote URL.
- [ ] Batch of 5 uploads all appear.
- [ ] YouTube link and channel import work.
- [ ] Duplicate upload is blocked.
- [ ] Edit title and creator; change shows in the gallery.
- [ ] Delete removes the item and the R2 object.
- [ ] Deleted item does not come back after sync.

### Settings (F-07, MCP, Pinterest)

- [ ] Change glass style and sliders; reload keeps them; reset restores defaults.
- [ ] Custom background survives reload.
- [ ] MCP toggles save and persist after reload.
- [ ] Create an MCP key, copy it once, revoke it.
- [ ] Pinterest preferences save and persist.

### Auth (F-08, MCP OAuth)

- [ ] Sign in with Google succeeds.
- [ ] Non-admin cannot reach `/admin` or call admin routes.
- [ ] Admin can.
- [ ] Delete account asks for Google confirmation and removes user data.
- [ ] MCP OAuth consent approve and deny both return to the client.

## Critical journeys to protect

1. Public gallery load and filter.
2. Admin upload with R2.
3. Board save and reload.
4. Sign-in and admin gate.
5. Media route serving a stored image.

## Regression checklist for any change

- [ ] Build passes.
- [ ] Gallery still loads signed out.
- [ ] Admin actions still require admin on the server.
- [ ] Boards still load for the signed-in user.
- [ ] No new console errors on `/`.
- [ ] Docs updated.

## Known gaps

- No component tests and no end-to-end tests.
- No CI workflow in the repo.
- Tests for the newest MCP routes are partial.
- No load test for the file store.
