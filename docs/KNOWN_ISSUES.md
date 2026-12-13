# Known issues

Last verified: 2026-12-13 (`Verified from source code`)

These are found issues and limits. They are not a wish list. Do not fix them without a user request.

Severity: High (data loss or security), Medium (broken behavior), Low (minor).

## KI-01 File store is single-writer

- Severity: High
- Description: all app data is in JSON files. Two app instances on separate disks will overwrite each other's changes.
- Affected: gallery, boards, profile, MCP, Pinterest state.
- Cause: `src/lib/*Service.ts` read, modify, and write whole files.
- Status: open by design.
- Workaround: run one instance, or put `data/` on shared storage.
- Files: `src/lib/galleryService.ts`, `src/lib/boardsService.ts`, `src/lib/rateLimit.ts`.

## KI-02 Lockfile does not match package.json

- Severity: High
- Description: `next` is declared at `15.5.29` but locked at `14.2.5`. `firebase` is declared `13.3.0`, locked `12.18.0`. `zod`, `jose`, `@modelcontextprotocol/sdk`, and `@modelcontextprotocol/ext-apps` are declared but absent from the lock. A `bun.lock` also exists.
- Afected: installs and builds are not reproducible.
- Evidence: `package.json` versus `package-lock.json`.
- Status: open.
- Next step: run `npm install`, then `npm run build`, then record the result.
- File: [DEPENDENCIES.md](DEPENDENCIES.md).

## KI-03 Legacy Firestore sync still in the client

- Severity: Medium
- Description: `src/lib/storage.ts` dynamically imports Firestore and writes `collections` and reads posters. The main data path is JSON files now.
- Risk: two sources of truth. A rules or project change can break board sync silently.
- Status: open.
- Files: `src/lib/storage.ts`, `src/lib/firestore.ts`, `firestore.rules`.

## KI-04 Poster section reachability unclear

- Severity: Low
- Description: the `poster` media kind exists (`AddModal` can upload posters, `useGallery` has a `posters` section, and `storage.ts` has poster keys), but no visible navigation to a poster wall was found in `AppSidebar` or `AppHeader`.
- Status: `Requires investigation`.
- Risk: dead UI path or hidden feature.

## KI-05 Test runner is not defined

- Severity: Medium
- Description: eleven `node:test` files exist (ten in `src/lib`, plus `firestore.rules.test.ts`), but `package.json` has no `test` script and no TS loader is configured. `npm test` fails.
- Status: open.
- Files: `src/lib/*.test.ts`, `firestore.rules.test.ts`.

## KI-06 Theme toggle is not wired

- Severity: Low
- Description: `src/lib/theme.ts` provides light and dark switching and stores `thumbfeed_theme`, but `layout.tsx` hard-codes the `dark` class and no control calls the helpers. Light palette exists but is unused.
- Status: `Unverified`.
- Files: `src/lib/theme.ts`, `src/app/layout.tsx`.

## KI-07 README drift (fixed)

- Severity: Low
- Description: the old README described AI auto-tagging, an AI prompt generator, OCR, and Python importers. Those are removed from the code. A user or agent could trust the old text.
- Fix: README rewritten on 2026-12-13.
- Status: closed for the README. Watch for stale claims elsewhere.

## KI-08 Board id lists keep deleted ids

- Severity: Low
- Description: deleting a thumbnail does not remove its id from board documents. `GET /api/boards/items` returns only items that still exist, so the count can overstate.
- Status: open, cosmetic.
- Files: `src/lib/galleryService.ts`, `src/lib/boardsService.ts`.

## KI-09 Admin allowlist has multiple copies

- Severity: Medium
- Description: admin emails are checked in `authContext.tsx`, `serverAuth.ts`, and `firestore.rules`. A change in one place can grant or deny access differently.
- Status: open.
- Fix idea: single constant, but rules cannot import TypeScript.

## KI-10 MCP signing secret is optional

- Severity: Medium
- Description: without `MCP_SIGNING_SECRET`, `mcpMediaTokens.ts` and OAuth fall back to a random per-process secret. Signed links and tokens break on restart or on a second instance.
- Status: open.
- Fix: require the variable in production.

## KI-11 Large client chunks

- Severity: Low
- Description: `AddModal.tsx` (~3500 lines) and `McpSettingsPanel.tsx` (~2400 lines) produce large lazy chunks.
- Status: open. See [PERFORMANCE.md](PERFORMANCE.md).

## KI-12 No automated deploy, no CI

- Severity: Low
- Description: no workflow file. Builds and doc checks are manual.
- Status: open. Do not add CI without user approval.

## KI-13 Pinterest extraction depends on private endpoints

- Severity: Medium
- Description: extraction scrapes Pinterest and YouTube pages. A markup change breaks it without warning.
- Status: open, inherent.
- Mitigation: URL and file upload remain the reliable paths.
