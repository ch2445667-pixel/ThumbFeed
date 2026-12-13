# App overview

Last verified: 2026-12-13 (`Verified from source code`)

## Product purpose

ThumbFeed is a personal and team library of YouTube thumbnail references. A user saves thumbnails that work well, adds design notes, and later searches them while planning a new video. The site owner curates a shared gallery that every visitor can browse.

## Target users

| User | What they need | What they can do |
| --- | --- | --- |
| Visitor, not signed in | Fast inspiration | Browse gallery, open a thumbnail, download it, copy colours, open the source |
| Signed-in user | Save references | Everything a visitor can do, plus boards, profile, Pinterest workspace |
| Admin | Curate the library | Everything a user can do, plus add, edit, and delete thumbnails, manage categories, connect R2, change MCP server settings |

Admin is defined by an email allowlist in code, not a database role. See [AUTHENTICATION.md](AUTHENTICATION.md).

## Main use cases

1. "Show me red gaming thumbnails with a face close-up." Use colour, niche, and style filters.
2. "Save these five for the next video." Add them to a board, then export the board as JSON.
3. "What colours does this thumbnail use?" Open detail view and copy the hex codes.
4. "Add this YouTube channel's best thumbnails." Admin add flow pulls channel videos.
5. "Let my AI assistant search my library." Connect an MCP client with OAuth or an API key.
6. "Bring my Pinterest references into one place." Connect Pinterest and sync selected boards.

## Core user journey

Visitor:

1. Opens `/`. The gallery loads page 1 (36 items) sorted random with a fixed seed.
2. Types in search or picks pills for niche, style, and colour. The list resets and refetches.
3. Clicks a card. The detail modal opens with the full image. The user copies a colour, downloads the image, or follows the source link.
4. Scrolls near the bottom. The next page appends.

Signed-in user:

1. Clicks "Sign in with Google". Firebase popup returns an ID token.
2. Saves a thumbnail to a board from the card or the modal.
3. Opens the boards drawer (moodboard) from the sidebar, reviews the board, exports JSON.
4. Opens Settings to change appearance or edit the profile.

Admin:

1. Signs in with an allowlisted Google account. The Add button and delete actions appear.
2. Uses `/admin` or the Add modal. Uploads files or pastes links.
3. The server optimizes images, stores them in R2 if connected, and writes metadata.
4. Edits or deletes items. Deletes are permanent after confirmation.

## Product rules

- The gallery is public. Boards and profile data belong to one user.
- Only admins can create, edit, or delete gallery items and categories.
- A thumbnail has one niche, zero or more styles, zero or more tags, zero or more colours.
- A board can hold up to 2000 thumbnail ids (`src/lib/boardsService.ts`, Firestore rule).
- A thumbnail can be in many boards. Boards store ids, not copies.
- Deleting a thumbnail removes it from the gallery and from R2, and from no board list automatically (`Verified from source code`, `deleteGalleryItem`).
- Downloads use the stored image. Format can be JPG or PNG.

## Terminology

| Term | Meaning in this app |
| --- | --- |
| Thumbnail | A saved image entry. Default media kind. |
| Poster | A second media kind for movie or show posters. Same data shape with `kind: 'poster'`. |
| Board / collection | A named list of thumbnail ids. Also called moodboard in the UI. |
| Niche / category | Main topic, for example Gaming or Tech. Editable list in `data/categories.json`. |
| Style | Visual pattern, for example "Face Close-up". Fixed list in `src/lib/types.ts`. |
| Colour family | A bucket such as red or neon green. See `src/lib/colorFamilies.ts`. |
| Trash | Soft-deleted thumbnails that an admin can restore (`galleryService` trash functions). |
| MCP key | A secret that lets an AI agent call the MCP server instead of using OAuth. |
| Grant | An OAuth consent record for one user and one MCP client. |

## Feature relationships

- Boards need thumbnails. A board shows items from `boards/items`.
- The detail modal is shared by gallery, board view, and Pinterest? No: Pinterest has its own pin modal. The gallery detail modal is `ThumbnailModal`.
- Appearance settings change every surface. See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md).
- MCP tools write to the same store as the UI, so changes appear on the next gallery fetch.
- R2 replaces the local file store as the durable copy when connected.

Dependency detail: [FEATURE_DEPENDENCIES.md](FEATURE_DEPENDENCIES.md).

## Expected behavior

- Signed-out visitor: gallery, detail modal, filters, static pages work. Boards, profile, Pinterest and MCP panels ask for sign-in.
- Slow network: skeleton or loader shows. See [COMPONENTS.md](COMPONENTS.md) for `InitialLoader`.
- Empty filter result: the gallery shows an empty state, not an error.
- Failed API call: a toast or inline error shows. The app stays usable.
- Server data file missing: services fall back to an empty list, not a crash (`readJsonFileSafe` patterns).
