# API reference

Last verified: 2026-12-13 (`Verified from source code`)

All routes are Next.js route handlers under `src/app/api/`. Unless noted, the body is JSON and the response is JSON. Errors use `safeErrorResponse`, which hides internals and logs a security event.

Common flow in every protected route: `checkRateLimit` -> `verifyCsrfAndJson` -> `requireUser` or `requireAdmin` -> zod parse -> service -> response.

Auth headers:

- `Authorization: Bearer <Firebase ID token>`
- `Content-Type: application/json`
- Browser requests must pass the origin check. Cross-site requests are refused.

Rate limit windows: mostly 60 s or 15 min. The table gives the request limit per window where checked.

## Public and gallery

| Route | Method | Auth | Request | Response | Limit |
| --- | --- | --- | --- | --- | --- |
| `/api/gallery` | GET | Public | Query: `id`, `search` (200), `niche` (80), `styles` (500), `colors` (300), `sort` (`latest`,`popular`,`random`), `seed` (int), `page`, `cursor`, `pageSize` (1 to 100) | `{ items, total, page, pageSize, nextCursor }`, ETag, `Cache-Control: public, max-age=15, stale-while-revalidate=60`, 304 on match | 160/min |
| `/api/gallery/facets` | GET | Public | none | Facet counts | 160/min |
| `/api/categories` | GET | Public | none | String list | 160/min |
| `/api/media/[...key]` | GET, HEAD, OPTIONS | Public with allowlist; signed `mcp_sig` and `exp` for MCP previews | Path key, query `w`, `fmt` | Image bytes. 404 if the key is not allowed. `Cache-Control: public, max-age=300` or `immutable` for small variants | none |
| `/api/pinterest/media` | GET | Signed `sig` and `exp` | Query `location` | Proxied image | none |
| `/.well-known/openid-configuration`, `/.well-known/jwks.json`, `/.well-known/oauth-authorization-server`, `/.well-known/oauth-protected-resource`, `/.well-known/oauth-authorization-server/api/mcp`, `/.well-known/oauth-protected-resource/api/mcp` | GET | Public | none | Discovery metadata | none |

## User data

| Route | Method | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `/api/boards` | GET | User | none | Board list |
| `/api/boards` | POST | User | `{ boards: CollectionBoard[] }` up to 200, ids max 2000 | `{ success, count }`. Limit 120/min |
| `/api/boards/items` | POST | User | `{ boardId?, thumbnailIds? }` max 2000 | `{ items, total }`. Limit 180/min |
| `/api/profile` | GET | User | none | Profile `{ name, photoURL }` |
| `/api/profile` | POST | User | `{ name` (80), `photoURL` (2M chars)` }` | `{ success, profile }`. 120/min; photo save 5/hour |
| `/api/profile` | DELETE | User | none | `{ success, message }`. 5/hour. Removes user folder and R2 files |
| `/api/categories` | POST | Admin | `string[]` or `{ categories: string[] }`, max 120, each 1 to 60 | `{ success, count }`. 30/min |

## Admin gallery

| Route | Method | Auth | Request | Response | Limit |
| --- | --- | --- | --- | --- | --- |
| `/api/thumbnails/update` | POST | Admin | `id?` or `imageUrl?` plus `title`, `creator`, `viewsEstimate` | `{ success, item }` | 60/15 min |
| `/api/thumbnails/delete` | POST | Admin | `id?`, `imageUrl?`, `r2Key?` | `{ success }` | 60/15 min |
| `/api/thumbnails/delete-category` | POST | Admin | `{ category }` max 60 | `{ success, strippedThumbnails, message }` | 20/15 min |
| `/api/r2/upload-thumbnail` | POST | Admin | One item or `{ items: [] }` max 100 | `{ items, maxImageBytes }` | 40/15 min |
| `/api/r2/status` | GET | Admin | none | `{ configured, bucketName, ... }` | none |
| `/api/r2/connect` | POST | Admin | `{ accountId, accessKeyId, secretAccessKey, bucketName, publicUrl? }` | Success or a friendly error | 10/hour |
| `/api/r2/sync` | POST | Admin | none | Sync counts | 20/15 min |
| `/api/youtube/channel` | POST | Admin | `{ channelUrl }` or `{ query }`, optional `limit` | Extracted video list | 15/15 min |
| `/api/youtube/details` | POST | Admin | `{ videoIds: string[] }` up to 30 | `{ details }` | 60/15 min |

## Pinterest

All under `/api/pinterest/`. `requireUser` unless marked admin.

| Route | Method | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `config` | GET | User | none | Connection state and account summary |
| `config` | POST | Admin | `{ appId, appSecret, redirectUriOverride? }` | Saved config |
| `config` | DELETE | Admin | none | Removed config |
| `connect-token` | POST | User | `{ accessToken, apiEnvironment? }` (`auto`, `production`, `sandbox`) | Connected account, boards |
| `disconnect` | POST | User | none | Disconnected |
| `oauth/url` | GET | User | none | `{ authUrl, redirectUri }` |
| `oauth/callback` | GET | Public | `code`, `state` | Redirect or completion page |
| `oauth/complete` | POST | User | `{ callbackInput }` | Connected |
| `boards` | GET | User | none | Boards with selection |
| `boards` | POST | User | `{ selectedBoardIds }` max 250 | Saved selection |
| `pins` | GET | User | `boardId`, `q` | Pins |
| `sync` | POST | User | Discriminated union: `plan` (`force?`, `boardIds?`), `step` (`boardId`, `boardName?`, `bookmark?`, `pageNumber`), `complete` (`syncedBoardIds`, `partialError?`) | Sync plan or progress |
| `preferences` | PATCH | User | `{ autoSyncEnabled?, syncInterval?, layout?, columns? }` | Saved preferences |
| `extract` | POST | Admin | `{ url? , urls? (max 50), text? }` | Extracted pins. 20/15 min |
| `test` | POST | User | none | Connection test result |

## MCP

| Route | Method | Auth | Notes |
| --- | --- | --- | --- |
| `/api/mcp` | POST, GET, DELETE, OPTIONS, HEAD | API key, OAuth token, or public read-only | Main MCP transport. Rate limit from `defaultRateLimitPerMin` of the key |
| `/api/mcp-settings` | GET | User | Current settings |
| `/api/mcp-settings` | PATCH | Admin | `{ enabled?, allowPublicReadOnly?, defaultRateLimitPerMin? (10-600), allowOriginalImageUrls?, oauthEnabled?, oauthAllowDynamicRegistration?, oauthAllowCimd? }` |
| `/api/mcp-settings/keys` | GET, POST | User | List keys; create `{ name (1-80), preset, permissions?, expiresAt? }` returns `{ key, secret }` once |
| `/api/mcp-settings/keys/[id]` | PATCH, DELETE | User | `{ action: revoke, activate, regenerate, update, ... }` |
| `/api/mcp-settings/logs` | GET, DELETE | User | Query `toolName`, `limit` (default 100), `keyId`, `search`, `status` |
| `/api/mcp-settings/oauth/clients` | GET, POST | User | List; create `{ clientName, redirectUris (1-15), allowedPermissions?, clientUri? }`, max 20 per 15 min |
| `/api/mcp-settings/oauth/clients/[id]` | PATCH, DELETE | User | `{ action: update, rotate_secret, enable, disable, ... }`, 40 per 5 min |
| `/api/mcp-settings/oauth/grants` | GET | User | Grants |
| `/api/mcp-settings/oauth/grants/[id]` | PATCH, DELETE | User | `{ permissions }` or revoke |
| `/api/mcp-settings/oauth/diagnostics` | POST | User | OAuth checks, 30 per 5 min |
| `/api/mcp-settings/test` | POST | User | `{ apiKey? }`, 30 per 5 min |
| `/api/mcp-settings/image-diagnostics` | POST | User | `{ apiKey? }`, 20 per 5 min |

## OAuth 2.1 for MCP

| Route | Method | Auth | Request | Response |
| --- | --- | --- | --- | --- |
| `/api/oauth/register` | POST, OPTIONS | Public | Client metadata | Client record, 201. 30 per 15 min |
| `/api/oauth/token` | POST, OPTIONS | Public with client auth | `grant_type`, `code`, `code_verifier`, `redirect_uri`, `refresh_token`, `resource` | Access token (1 h), refresh token (30 days) |
| `/api/oauth/revoke` | POST, OPTIONS | Public with client auth | `token`, `client_id`, `client_assertion` | Revoked |
| `/api/oauth/authorize` | GET | Public | `client_id`, `redirect_uri`, `state`, `scope`, ... | Redirect to the consent page |
| `/api/oauth/authorize/inspect` | GET | Public | Same params | Consent details. 120/min |
| `/api/oauth/authorize/decision` | POST | User | `{ decision: approve or deny, client_id, redirect_uri, code_challenge (S256), state?, scope?, resource?, permissions? }` | Redirect with `code` or `error`. 40 per 5 min |

Security details: PKCE is required (`S256`). Access tokens are JWTs. Signing uses `MCP_OAUTH_PRIVATE_JWK` when set, else an HMAC secret. See [features/MCP_SERVER.md](features/MCP_SERVER.md).

## Error format

Error responses are JSON with a message and status. Validation errors return 400. Missing or bad auth returns 401. Not an admin returns 403. Rate limit returns 429 with `Retry-After`. Unexpected failures return 500 with a generic message.

## Unverified

- Exact field names for a few Pinterest responses.
- Rate limits for routes not marked above.
- Whether a reverse proxy adds extra headers in production.
