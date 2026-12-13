# Integrations

Last verified: 2026-12-13 (`Verified from source code`)

## Summary

| Service | Purpose | Auth | Required env | Files |
| --- | --- | --- | --- | --- |
| Firebase Auth | Google sign-in, ID tokens | Public web API key in config | none beyond config file | `src/lib/firebase.ts`, `src/lib/authContext.tsx` |
| Firebase Firestore | User docs, legacy board sync | Firebase client SDK, rules | none | `src/lib/firestore.ts`, `src/lib/storage.ts`, `firestore.rules` |
| Cloudflare R2 | Image storage and JSON mirror | S3 access key | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`, `R2_PUBLIC_URL` | `src/lib/r2.ts`, `src/lib/r2Sync.ts` |
| Pinterest API v5 | Boards and pins | OAuth 2.0 token or pasted token | `PINTEREST_APP_ID`, `PINTEREST_APP_SECRET`, `PINTEREST_REDIRECT_URI`, `PINTEREST_TOKEN_SECRET` | `src/lib/pinterest*.ts` |
| YouTube (public web) | Thumbnail and metadata extraction | None | none | `src/lib/extractorsService.ts`, `src/app/api/youtube/*` |
| Google Fonts | Urbanist font | None | none | `src/app/layout.tsx` |
| MCP clients | AI tools use the gallery | OAuth 2.1 or API key | `MCP_SIGNING_SECRET`, `MCP_OAUTH_PRIVATE_JWK` | `src/lib/mcp*.ts` |

## Firebase Auth

- Why: Google sign-in without building an auth system.
- How: the client SDK signs in and returns an ID token. The server verifies it against Google's certs.
- Data sent: standard Firebase auth requests. No gallery data.
- Failure: sign-in popup errors show in the sidebar. Server requests without a valid token get 401.
- If it stops: no user can sign in. Public gallery still works.

## Firestore

- Why: earlier versions stored user profiles and collections there. Rules and tests remain.
- Current use: `src/lib/storage.ts` dynamically imports Firestore for board sync and legacy poster reads. `src/lib/firebase.ts` deletes the user doc and collections on account deletion.
- Rules: default deny, owner or admin access. See [DATABASE.md](DATABASE.md).
- Failure: dynamic imports are wrapped so the app continues. Sync may not happen.
- If it stops: boards still save to the JSON store and R2.

## Cloudflare R2

- Why: durable image storage and a copy of JSON data, after moving off Supabase.
- How: `@aws-sdk/client-s3` with an R2 endpoint. Config comes from env first, then `data/r2-config.json` saved by the admin connect route.
- Data sent: images (JPEG, WebP), JSON documents under `_app_data/`.
- Data received: objects and JSON on sync.
- Public URL: images can be served from the public bucket host, or through `/api/media` when no public base is set.
- Limits: unknown. Bucket limits come from Cloudflare (`Unverified`).
- Failure: uploads fall back to storing the remote URL. Sync logs a warning.
- If it stops: new images cannot be stored in the bucket. Existing links may break.

## Pinterest

- Why: users already collect thumbnail references there.
- How: OAuth 2.0 (or a pasted token). App credentials are admin-managed. Tokens are encrypted at rest in `data/pinterest/credentials.json` using a key file.
- Scopes: read-only list in `PINTEREST_READ_ONLY_SCOPES` (`src/lib/pinterestTypes.ts`). Exact scopes `Unverified` without reading the constant.
- Data sent: board and pin read requests.
- Data received: boards, pins, media URLs, rate limit headers.
- Sync: manual or interval. Client-driven through `POST /api/pinterest/sync` in plan, step, complete phases. Board sync concurrency 2.
- Rate limits: tracked per user from API headers and shown in the UI. The app tracks `estimatedRequestsToday`.
- Failure: partial sync status and an error string. The previous data stays.
- If it stops: the Pinterest tab shows an error. The main gallery is unaffected.

## YouTube

- Why: admins need a channel's thumbnails and metadata fast.
- How: public page HTML and endpoints plus oEmbed. There is no YouTube Data API key. Requests go through `ssrfFetch` where user input is involved.
- Data: video ids, titles, channel names, thumbnails from `i.ytimg.com`.
- Failure: extraction error text in the add modal.
- Risk: YouTube can change page structure. Treat extractors as fragile.
- If it stops: manual URL and file upload still work.

## MCP clients

Clients named in the settings panel: ChatGPT, Claude.ai, Freebuff, OpenCode, Claude Code, Cursor, Windsurf / VS Code / n8n, Gemini CLI, Codex, and raw HTTP.

- How: client registers, user approves scopes on `/oauth/authorize`, client exchanges the code for tokens. Or the user creates an API key.
- Data sent: gallery tool calls.
- Data received: JSON tool results and signed image URLs.
- Discovery: `/.well-known/*` endpoints.
- Failure: JSON-RPC style errors in the response. Audit log records denied calls.
- If it stops: AI connections fail. The web app is unaffected.

## No analytics or error service

No analytics, tag manager, or crash reporter package appears in `package.json` or in `src/`. Do not state that one exists.
