# Removed features

Last verified: 2026-12-13 (`Verified from Git history`)

Do not reintroduce these features by accident. Each entry is based on a commit or a deleted file in Git history. Where the reason is unknown, it says so.

## Supabase storage

- What it did: uploaded thumbnails and stored data in Supabase.
- Removed: 2026-11-12, commit `5070842`.
- Reason: replaced by Cloudflare R2 (commit message: "migrate storage from Supabase to Cloudflare R2").
- Files removed: `src/lib/supabase.ts`, `src/lib/supabaseServer.ts`, `src/app/api/supabase/upload-thumbnail/route.ts`.
- Replacement: `src/lib/r2.ts`, `src/lib/r2Sync.ts`.
- Legacy code left: no references found in `src/`.
- Related decision: D-02.

## AI tagger and Gemini helper

- What it did: generated tags and analysis for thumbnails with a Google AI model.
- Removed: 2026-11-14, commit `485970e` (rebrand).
- Reason: `Unverified`. The commit message is only "chore: rebrand project to ThumbFeed".
- Files removed: `src/app/api/ai-tagger/route.ts`, `src/lib/gemini.ts`.
- Replacement: manual metadata editing and the MCP tools for AI clients.
- Conflict if re-added: needs a new API key and env var. Do not assume the old UI copy is still accurate.
- README note: the old README still described this feature. It is now corrected.

## Python Pinterest importers

- What they did: bulk imported and tagged Pinterest images from the command line.
- Removed: 2026-11-14, commit `485970e`.
- Files removed: `scripts/pinterest_importer.py`, `scripts/fetch_pinterest_board.py`.
- Replacement: the in-app Pinterest integration (`src/lib/pinterestClient.ts`, `/api/pinterest/extract`) and the admin Pinterest add flow.
- Reason: `Unverified`, likely replaced by the in-app flow.

## Old top-level UI components

- What they were: earlier navigation and filter components.
- Removed: 2026-10-04 and 2026-11-14.
- Files removed: `Navbar.tsx`, `TopBar.tsx`, `FloatingDock.tsx`, `SearchModal.tsx`, `ProgressiveBlur.tsx`, `CategoryPills.tsx`, `FilterBar.tsx`, `FilterModal.tsx`, `ThemeToggle.tsx`, `ViewModeToggle.tsx` (commit `b8ad641`).
- Replacement: `AppHeader.tsx`, `AppSidebar.tsx`, `FilterPillBar.tsx`, and their internal modes.
- Conflict: do not bring back a second navigation layer. The current shell has one sidebar and one header.

## Seeded TMDB poster set

- What it did: shipped a fixed set of movie posters in the gallery.
- Removed: 2026-10-04, commit `3511bf1` ("Remove the seeded TMDB poster set").
- Replacement: none. The poster media kind remains for manual uploads.
- Related bug: deleted posters came back through sync before the deleted-key registry existed.

## Mock data and local image cache

- Files removed: `src/lib/mockData.ts` (2026-11-14) and `src/lib/imageCache.ts` (2026-10-04).
- Replacement: the JSON store plus R2 and the gallery client cache.
- Do not add demo data to the live store.

## Poster sync route

- File removed: `src/app/api/posters/sync/route.ts` (2026-11-14).
- Replacement: `/api/r2/sync` handles data sync.

## AI design prompt generator (README claim)

- Status on 2026-12-13: not present anywhere in `src/`. The old README claimed it. Treat it as removed or never completed.
- Reason: `Unverified`.
- If the user asks for it: build it as a new feature, with a new decision entry.

## OCR detection (README claim)

- Status on 2026-12-13: OCR text is stored and displayed (`ocrText`), but no OCR engine is in the repo. The old README implied automatic detection.
- Reality: text must come from an uploader, an imported record, or an edit. See [FEATURES.md](FEATURES.md) F-02.
- Reason: `Unverified`.

## Not found in history

No evidence of a payments, notifications, comments, or public sharing feature. Do not document them as removed, because they may never have existed.
