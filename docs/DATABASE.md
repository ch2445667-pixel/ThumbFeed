# Database

Last verified: 2026-12-13 (`Verified from source code`)

## Technology

There is no SQL or document database server. The primary store is JSON files in `data/`, read and written by `src/lib/*Service.ts` and `src/lib/*Store.ts`. Cloudflare R2 keeps a mirror of the same JSON plus the images. Firebase Firestore is used for auth-linked user data and legacy board sync, protected by `firestore.rules`.

All paths below are from the repository root. Do not put real user data into docs.

## JSON file store

| File | Contents | Written by | Read by |
| --- | --- | --- | --- |
| `data/thumbnails.json` | Array of `ThumbnailItem` | `galleryService.saveGalleryItems`, update, delete | gallery, facets, MCP, stats |
| `data/deleted.json` | Permanently deleted keys (id, URL, hash) | `galleryService` delete | sync guards |
| `data/trash.json` | Soft-deleted items with `trashedAt`, `trashedBy` | `moveThumbnailsToTrash` | trash list, restore |
| `data/boards.json` | Legacy shared boards | not written by the current app | `boardsService` fallback for an admin with no boards |
| `data/categories.json` | String list | `categoriesService` | gallery filters, add modal |
| `data/user-profile.json` | Legacy single profile | not written by the current app | profile route fallback |
| `data/rate-limits.json` | Bucket map `{ key: { count, resetAt } }` | `rateLimit.ts` | `rateLimit.ts` |
| `data/r2-config.json` | R2 credentials (gitignored) | `/api/r2/connect` | `r2.ts` |
| `data/users/<uid>/boards.json` | Boards for one user | `boardsService` | boards API |
| `data/users/<uid>/profile.json` | Profile for one user | profile route, R2 sync | profile API |
| `data/mcp/settings.json` | Global MCP settings object | `mcpStore` | MCP routes |
| `data/mcp/keys.json` | API key records (hash only) | `mcpStore` | MCP routes |
| `data/mcp/audit-logs.json` | Last 500 audit entries, 30 days | `mcpStore` | logs API |
| `data/mcp/oauth-clients.json` | OAuth clients, max 50 manual and 100 dynamic | `mcpOAuthStore` | OAuth routes |
| `data/mcp/oauth-codes.json` | Auth codes, max 500, 5 min TTL | `mcpOAuthStore` | token route |
| `data/mcp/oauth-grants.json` | Grants, max 300 | `mcpOAuthStore` | consent and grants API |
| `data/pinterest/credentials.json` | Encrypted Pinterest app credentials | `pinterestStore` | Pinterest routes |
| `data/pinterest/encryption-key.json` | Local encryption key | `pinterestStore` | `pinterestStore` |
| `data/pinterest/users/<uid>.json` | Per-user Pinterest token and state | `pinterestStore` | Pinterest routes |

`Verified from source code`. Note: some of these files are tracked in Git. `data/r2-config.json` and other secrets are gitignored. `.gitignore` also excludes `AUDIT.md` and local artifacts.

### Write pattern

Writes build the full array or object, then write to a temp file and rename it. This keeps a half-written file from replacing good data. Example: `galleryService` and `rateLimit.ts`.

### Concurrency

The store assumes one Node process. Two instances writing the same file can lose updates (`KI-01` in KNOWN_ISSUES).

## Data shapes

### ThumbnailItem

Required: `id`, `title`, `imageUrl`, `niche`, `styles`, `tags`, `source`, `createdAt`.

Optional: `kind` (`thumbnail` or `poster`), `creator`, `sourceUrl`, `colors` (up to 10), `thumbSmallUrl`, `width`, `height`, `ocrText`, `emotion`, `breakdownNotes`, `viewsEstimate`, `subscribersCount`, `publishedTime`, `likesCount`, `isFavorite`, `trashedAt`, `trashedBy`, `imageHash`, `updatedAt`.

`source` is one of `pinterest`, `youtube`, `upload`, `curated`, `r2-storage`.

### CollectionBoard

`id`, `name` (max 120), `description` (max 500), `thumbnailIds` (max 2000), `createdAt`, optional `colorTheme` (max 32).

### MCP records

`McpApiKeyRecord`: `id`, `name`, `keyPrefix`, `keyLast4`, `keyHash`, `ownerUid`, `ownerEmail`, `ownerIsAdmin`, `preset` (`readonly`, `editor`, `custom`), `permissions`, `createdAt`, `expiresAt`, `lastUsedAt`, `revokedAt`, `usageCount`.

`McpAuditLogEntry`: `id`, `timestamp`, `keyId`, `keyName`, `ownerUid`, `action`, `toolName`, `status` (`success`, `error`, `denied`), `durationMs`, optional `affectedIds`, `summary`, `error`.

## Cloudflare R2 keys

| Key | Contents |
| --- | --- |
| `_app_data/thumbnails.json` | Gallery mirror |
| `_app_data/boards.json` | Legacy boards |
| `_app_data/categories.json` | Categories mirror |
| `_app_data/user-profile.json` | Legacy profile |
| `_app_data/deleted.json` | Deleted keys |
| `_app_data/trash.json` | Trash |
| `_app_data/users/<uid>/boards.json` | Boards per user |
| `_app_data/users/<uid>/profile.json` | Profile per user |
| `_app_data/mcp/*.json` | MCP settings, keys, logs, OAuth files |
| `_app_data/pinterest/credentials.json`, `encryption-key.json` | Pinterest secrets |
| Image keys | `img-*`, `poster-*`, plus small variants |

See [STORAGE_AND_CACHING.md](STORAGE_AND_CACHING.md).

## Firestore

Defined in `firestore.rules` and described by `firebase-blueprint.json` and `security_spec.md`. Default deny on every unmatched path.

```mermaid
erDiagram
  USERS ||--o{ COLLECTIONS : owns
  THUMBNAILS }o--o{ COLLECTIONS : "ids in thumbnailIds"
  USERS {
    string id PK
    string email
    string displayName
    string photoURL
    timestamp createdAt
    timestamp updatedAt
  }
  COLLECTIONS {
    string id PK
    string userId FK
    string name
    string description
    list thumbnailIds
    string colorTheme
    timestamp createdAt
    timestamp updatedAt
  }
  THUMBNAILS {
    string id PK
    string title
    string imageUrl
    string niche
    list colors
    list tags
    timestamp updatedAt
  }
```

Rules summary (`Verified from configuration`):

- `/users/{userId}`: owner or admin only. No list. Create requires an exact key set and matching email. Update cannot change `id`, `email`, or `createdAt`. Role and plan fields are rejected.
- `/collections/{collectionId}`: owner or admin. Create and update use strict field allowlists and server timestamps. `thumbnailIds` max 2000.
- `/thumbnails/{thumbnailId}`: public read, admin write.
- Ids must match `^[a-zA-Z0-9_\-]+$`, 1 to 128 chars.

The live deployment state of these rules is `Unverified`. The test file `firestore.rules.test.ts` checks the file contents against `security_spec.md`, not a live project.

## Which features use which store

| Feature | Store |
| --- | --- |
| Gallery, detail, MCP thumbnails | `thumbnails.json` and R2 mirror |
| Boards | per-user `boards.json` and Firestore `collections` |
| Categories | `categories.json` |
| Profile | per-user profile file, R2, Firestore `users` |
| MCP | `data/mcp/*` |
| Pinterest | `data/pinterest/*` |
| Rate limits | `rate-limits.json` |

## Migration and retention

- No migration framework. One-off scripts live in `scripts/`. Examples: `upload_local_thumbnails_to_r2.mjs` moves local image files to R2.
- Deleted items stay in `deleted.json` as keys so a sync cannot bring them back. Trash keeps items until restored or purged.
- Audit log is capped at 500 entries and 30 days.
- Rate limit buckets are pruned after they reset.

## Unverified

- The live Firestore rules and indexes.
- Whether production uses only R2, only files, or both.
- The exact contents of `data/` in production.
