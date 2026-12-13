# Decisions

Last verified: 2026-12-13 (`Verified from Git history` and `Verified from source code`)

Reasoning is only recorded where the repository supports it. Where the reason is unknown, the entry says so.

## D-01 Store data in JSON files, not a database

- Date: present from the first version (`cee7226`). Exact choice date unknown.
- Decision: keep app data in JSON files under `data/`.
- Reason: `Requires investigation`. Likely simplicity for a single-owner app. Not stated in the repo.
- Alternatives: a database server.
- Advantages: no database to run, easy backup, readable data.
- Disadvantages: single writer, full-file rewrites, no queries at scale.
- Status: active.
- Related: `src/lib/galleryService.ts`, [DATABASE.md](DATABASE.md).

## D-02 Move storage from Supabase to Cloudflare R2

- Date: 2026-11-12, commit `5070842`.
- Decision: use R2 for images and JSON mirroring. Delete Supabase code.
- Reason: the commit message is only "feat: migrate storage from Supabase to Cloudflare R2". Recorded reason: storage cost and egress concerns fit R2. That part is inference, mark `Unverified`.
- Alternatives: stay on Supabase.
- Consequences: R2 env vars or a saved config are now required for uploads. Media route proxies R2 when no public URL.
- Related: `src/lib/r2.ts`, `src/lib/r2Sync.ts`, [STORAGE_AND_CACHING.md](STORAGE_AND_CACHING.md).

## D-03 Admin is an email allowlist

- Date: present from early versions. Hardened 2026-11-14 (`8159080`).
- Decision: admin rights come from a hard-coded email allowlist, checked on the client and again on the server, plus the same list in `firestore.rules`.
- Reason: the app has one owner. A roles table was not needed.
- Advantages: simple, no admin UI to protect.
- Disadvantages: any allowlist change is a code change. Two copies can drift.
- Status: active.
- Related: `src/lib/authContext.tsx`, `src/lib/serverAuth.ts`, `firestore.rules`, [AUTHENTICATION.md](AUTHENTICATION.md).

## D-04 Firebase for identity

- Date: first version.
- Decision: use Firebase Auth with Google sign-in. Verify tokens on the server with Google certs.
- Reason: no password handling, trusted token verification.
- Alternative: build sessions with cookies.
- Consequence: every API request carries a Bearer token. No server session store.
- Status: active.

## D-05 Keep a public gallery with admin-only writes

- Date: first version. Enforced in rules and routes.
- Decision: everyone reads, only admin writes.
- Reason: the gallery is a public inspiration library.
- Consequence: no per-user private thumbnails. Boards are private.

## D-06 Client-driven Pinterest sync

- Date: 2026-11-14 onward.
- Decision: `usePinterest` runs the sync in plan, step, and complete calls from the browser.
- Reason: `Requires investigation`. It avoids a long server job and keeps progress visible.
- Disadvantages: the tab must stay open. Long syncs are fragile.
- Related: `src/lib/usePinterest.ts`, `src/app/api/pinterest/sync/route.ts`.

## D-07 MCP inside the same Next.js app

- Date: 2026-12-13, commit `a2ddd4a`.
- Decision: serve MCP over `/api/mcp`, with OAuth 2.1 and API keys sharing the same services as the UI.
- Reason: commit adds MCP support. The reason for same-app versus a separate service is `Unverified`.
- Consequence: MCP traffic hits the same process and rate limits. Tool changes can affect gallery data.
- Related: `src/lib/mcpServer.ts`, [features/MCP_SERVER.md](features/MCP_SERVER.md).

## D-08 400 px WebP variant for the wall

- Date: 2026-10-05, commit `de97802`.
- Decision: store a small WebP for grids and load the original only in the modal.
- Reason: commit says "cut egress".
- Consequence: upload makes two files. Cards fall back to `imageUrl` when the variant is missing.
- Status: active.

## D-09 Permanent delete plus a deleted-key registry

- Date: 2026-10-04 to 2026-11-12.
- Decision: deleting removes the item and the R2 object, and records keys in `deleted.json` so sync cannot restore it.
- Reason: earlier bugs resurrected deleted posters through sync (commit history).
- Consequence: restoring a deleted item requires manual removal from `deleted.json`.
- Related: `src/lib/galleryService.ts`, `src/lib/storage.ts`.

## D-10 Rebrand to ThumbFeed but keep old storage keys

- Date: 2026-11-14, commit `485970e`.
- Decision: change visible branding and package name, keep `thumbvault_*` browser keys and some old paths.
- Reason: `Unverified`. Likely to avoid data loss.
- Consequence: mixed naming remains. Do not rename those keys without a migration.

## D-11 File-backed rate limiting

- Date: 2026-11-14.
- Decision: keep buckets in memory and flush to `data/rate-limits.json`.
- Reason: no Redis, survive restarts.
- Consequence: per-instance limits, not global. A multi-instance deploy weakens limits.

## D-13 Compact, paged MCP list results

- Date: 2026-12-13.
- Decision: list, search, collection, and trash tools return compact JSON with `hasMore` and a next cursor. `list_thumbnails` and `search_thumbnails` default to a concise item shape, with `responseFormat: detailed` as the opt-in.
- Reason: every returned token costs the agent context, and pretty-printed full records are the largest cost in this server. A model also needs `hasMore` to page instead of stopping early.
- Alternatives: keep full records and pretty JSON (rejected: bloats context); cursor-only paging (rejected: strands the agent).
- Consequences: agents that want notes or OCR text must ask for them. The compact shape is a contract. Keep the fields stable.
- Related: `src/lib/mcpServer.ts`, [features/MCP_SERVER.md](features/MCP_SERVER.md).

## D-12 Documentation system

- Date: 2026-12-13.
- Decision: add a central project brain plus topic docs, a doc check script, and maintenance rules in `AGENTS.md`.
- Reason: the user switches between AI models and needs model-independent project memory.
- Consequence: every future code change includes a documentation update. `npm run docs:check` guards links and paths.
