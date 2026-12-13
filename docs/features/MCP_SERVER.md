# Feature F-11: MCP server

Status: Active
Last verified: 2026-12-13 (`Verified from source code`)

## Purpose

Let AI assistants and coding agents use the ThumbFeed gallery as a tool. A user connects a client once, then the client can list, search, upload, edit, organize, and report on thumbnails.

## Entry points

| Thing | Location |
| --- | --- |
| MCP transport | `src/app/api/mcp/route.ts` (POST, GET, DELETE, OPTIONS, HEAD) |
| Tool definitions | `src/lib/mcpServer.ts` |
| Settings and keys | `src/lib/mcpStore.ts`, `src/lib/mcpTypes.ts` |
| OAuth clients, codes, grants | `src/lib/mcpOAuthStore.ts` |
| JWT issue and verify | `src/lib/mcpOAuthTokens.ts` |
| Scopes | `src/lib/mcpOAuthScopes.ts` |
| Signed image URLs | `src/lib/mcpMediaTokens.ts` |
| Widget HTML for images | `src/lib/mcpGalleryWidget.ts` |
| Settings UI | `src/components/McpSettingsPanel.tsx` |
| Consent UI | `src/app/oauth/authorize/page.tsx` |
| Discovery | `src/app/.well-known/*` and `/.well-known/*/api/mcp` |

## Authentication modes

1. OAuth 2.1 with PKCE (S256 only). Access token 1 hour, refresh token 30 days, auth code 5 minutes.
2. API key. The full secret is shown once at creation. Only a hash is stored. Keys can expire and can be revoked. `lastUsedAt` and `usageCount` update.
3. Public read-only. Works only when `allowPublicReadOnly` is on and only for read tools.

Signing: RS256 with `MCP_OAUTH_PRIVATE_JWK` when set. Otherwise HMAC with `MCP_SIGNING_SECRET`. Without that env var, a random process secret is used and tokens break on restart (KI-10).

## Tools (28)

| Tool | Purpose |
| --- | --- |
| `list_thumbnails` | Paged list |
| `search_thumbnails` | Text search with filters |
| `get_thumbnail` | One item by id |
| `get_thumbnail_image` | Image content or signed URL |
| `get_thumbnail_images` | Batch images |
| `show_thumbnail_gallery` | Visual gallery in chat (1 to 24 ids) |
| `show_thumbnail` | One large detail card in chat |
| `refresh_thumbnail_urls` | Re-sign preview URLs for an open gallery |
| `upload_thumbnail` | Add an item, up to 10 MB image |
| `update_thumbnail` | Edit metadata |
| `toggle_favorite` | Flip `isFavorite` |
| `bulk_update_thumbnails` | Batch edit |
| `trash_thumbnails` | Soft delete |
| `list_trash` | Trash list |
| `restore_thumbnails` | Restore from trash |
| `find_duplicate_thumbnails` | Duplicate report |
| `list_collections` | Boards |
| `get_collection` | One board |
| `create_collection` | New board |
| `update_collection` | Rename or edit board |
| `delete_collection` | Delete board |
| `organize_collection_thumbnails` | Add or remove ids in a board |
| `manage_categories` | Add or remove categories |
| `extract_youtube_info` | YouTube metadata |
| `extract_pinterest_pins` | Pinterest pins |
| `get_app_stats` | Counts and storage stats |
| `get_app_settings` | Read app settings |
| `update_app_settings` | Write app settings |

`Verified from source code` for the list. The exact input schema of each tool is in `mcpServer.ts`. Read it before you call or change a tool.

## Response shape and limits

- List tools return compact JSON: `total`, `page`, `hasMore`, `nextPage`, and compact items. Compact items keep id, title, creator, niche, styles, 8 tags, 4 colours, size, views, links, and favourite. Notes, OCR text, source metadata, and timestamps appear only with `responseFormat: detailed` on `list_thumbnails` and `search_thumbnails`.
- `get_collection` pages with `page` and `limit`. `list_trash` pages with `offset` and `limit`.
- Page sizes: list and search default 20 and allow 50. Trash allows 100. Image batches allow 8.
- Original images are re-encoded if above 2 MB, and previews are 640 px (480 px in a batch).
- Errors use `isError: true` (model-fixable) and name the next call. Example: a missing thumbnail says to use `search_thumbnails`.

## Chat widget compatibility

Two templates serve the same gallery HTML:

| Host | Resource URI | MIME type |
| --- | --- | --- |
| Claude and other MCP Apps hosts | `ui://widget/thumbfeed-gallery.html` | `text/html;profile=mcp-app` |
| ChatGPT | `ui://widget/thumbfeed-gallery-chatgpt.html` | `text/html+skybridge` |

`openai/outputTemplate` points to the Skybridge URI. ChatGPT refuses to render a widget whose template has any other MIME type. The `ui.resourceUri` meta keeps the MCP Apps URI. Both tools (`show_thumbnail_gallery`, `show_thumbnail`) return `structuredContent` and the template meta on the result.

## Settings UI

`src/components/McpSettingsPanel.tsx` opens on **Connect apps**. Tabs are Connect apps, Access keys, Advanced, Tools, Activity. A 3-step card explains the flow in plain words, and the header switch turns the server on or off. Advanced holds the OAuth switches and discovery URLs.

## Permissions

| Permission id | Area | Admin owner required |
| --- | --- | --- |
| `thumbnails:read` | Read | No |
| `thumbnails:view_original` | Read original URL | No |
| `thumbnails:upload` | Create | Yes |
| `thumbnails:edit` | Edit | Yes |
| `tags_categories:manage` | Categories | Yes |
| `collections:manage` | Boards | No |
| `bulk:execute` | Bulk operations | Yes (for destructive bulk) |
| `thumbnails:trash` | Soft delete | Yes |
| `thumbnails:restore` | Restore | Yes |
| `app:stats` | Stats | No |
| `app:settings` | Settings | Yes |

Presets: `readonly`, `editor`, `custom`. A key or grant carries a permission list. A permission that needs an admin owner is refused for a non-admin key.

## Settings

Global, in `data/mcp/settings.json`: `enabled`, `allowPublicReadOnly`, `defaultRateLimitPerMin` (10 to 600, default 90), `allowOriginalImageUrls`, `oauthEnabled`, `oauthAllowDynamicRegistration`, `oauthAllowCimd`. See [SETTINGS.md](../SETTINGS.md).

Caps: 50 manual clients, 100 dynamic clients, 500 codes, 300 grants. Audit log keeps 500 entries for 30 days.

## User flow

1. Sign in.
2. Open Settings, MCP tab.
3. Choose a client preset (ChatGPT, Claude, Freebuff, Cursor, ...) or create an API key.
4. For OAuth: the client opens `/api/oauth/authorize`, the user sees the consent page, approves permissions.
   The `state` value is opaque and may be long. Gemini and other Google connectors send a large state blob, so `state` is accepted up to 8192 characters. See `src/app/api/oauth/authorize/decision/route.ts`.
5. The client calls `/api/mcp` with the token.
6. Activity tab shows the audit log.

## Error behavior

- Denied permission: error result and a `denied` audit entry.
- Rate limit: 429.
- Disabled server: request refused.
- Bad or expired token: 401.
- Tool failure: error text plus a `error` audit entry.

## Testing

- Create a key, call `list_thumbnails` with curl.
- Revoke the key, confirm 401.
- Toggle `enabled` off, confirm refusal.
- Run the settings test and image diagnostics buttons.
- Run an OAuth client through consent, then refresh.

## Risks if changed

- Permission mapping errors can expose write tools to read-only keys.
- Signing changes invalidate every outstanding token.
- Tool changes affect AI clients and the audit log format.
- The server writes to the same store as the UI. Keep the same validation and dedupe.

## Unverified

- Which tools the public read-only mode allows in every code path.
- Behavior with multiple app instances (see KI-01 and KI-10).
