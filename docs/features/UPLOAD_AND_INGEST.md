# Feature F-04: Upload and ingest

Status: Active, admin only
Last verified: 2026-12-13 (`Verified from source code`)

## Purpose

Get thumbnail images into the gallery from files, URLs, YouTube, or Pinterest, with metadata and storage handled in one flow.

## Entry points

| Thing | Location |
| --- | --- |
| Main UI | `src/components/AddModal.tsx` |
| Admin page | `src/app/admin/page.tsx` |
| Server pipeline | `src/lib/thumbnailUploadService.ts` |
| Client image prep | `src/lib/imageOptimizer.ts`, `imagePreload.ts`, `dimensions.ts` |
| Extractors | `src/lib/extractorsService.ts` |
| Save route | `src/app/api/r2/upload-thumbnail/route.ts` |
| YouTube routes | `src/app/api/youtube/channel/route.ts`, `youtube/details/route.ts` |
| Pinterest extract | `src/app/api/pinterest/extract/route.ts` |
| Colour tools | `src/lib/colorExtract.ts`, `colorFamilies.ts` |

## Tabs and inputs

| Tab | Input | Result |
| --- | --- | --- |
| Upload | Drag and drop or file picker, optional category and boards | Queued images, optimized in the browser |
| YouTube | Video URL, channel URL, or search text | Video list with thumbnails; pick some |
| Pinterest | Pin URL, board URL, or pasted text | Extracted pins; pick some |

Media kind: `thumbnail` (default) or `poster`. Posters use the id prefix `poster-` and a 1000 px max side.

## Limits

| Limit | Value |
| --- | --- |
| Client image size | 15 MB |
| MCP image size | 10 MB |
| Batch size | 100 items |
| Client chunk size | 4 uploads per request |
| Accepted formats | JPEG, PNG, WebP, GIF, AVIF for the server sharp path |
| Title | 1 to 180 chars |
| Creator | up to 100 chars |
| Niche | up to 60 chars |
| Styles | up to 15 |
| Tags | up to 30 |
| Colours | up to 10 |

## Server pipeline

1. `requireAdmin`, CSRF check, rate limit (40 per 15 min), zod validation.
2. For each item: fetch the image if it is a data URL or remote URL, with size and content checks.
3. `sharp`: rotate by EXIF, resize inside 1280 (or 1000 for posters), encode JPEG quality 82.
4. Make a 400 px WebP at quality 75.
5. If R2 is configured, upload both. Otherwise keep the safe external URL.
6. Save the item with `imageUrl`, `thumbSmallUrl`, `width`, `height`, `imageHash`, timestamps.
7. `galleryService` dedupes against existing items and `deleted.json`, writes the file, invalidates the cache, mirrors to R2.

## States

- Loading: progress bar and phase text ("Uploading N thumbnails to storage...").
- Empty: no queue, submit disabled.
- Error: per-item error list plus a red message.
- R2 missing: inline warning that cloud upload is off.
- Duplicate: item is skipped with a message.

## Keyboard

- `Ctrl/Cmd + Enter` submits the active text field.
- `Escape` closes the modal.

## Risks if changed

- The dedupe keys are the guard against duplicate rows. Do not weaken them.
- The image size and format limits protect the server from bad input.
- The R2 fallback path must keep a valid absolute URL, or the gallery shows broken images.
- This modal also handles board assignment. A change can affect F-03.

## Testing

See the upload block in [../TESTING.md](../TESTING.md). Always test one item with R2 on and one with R2 off.
