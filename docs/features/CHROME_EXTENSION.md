# Feature F-12: Chrome extension

Status: Active, standalone
Last verified: 2026-12-13 (`Verified from source code`)

## Purpose

Grab the maximum resolution thumbnail of the YouTube video in the current tab, download it, or save a record for later.

## Files

| File | Purpose |
| --- | --- |
| `extension/manifest.json` | Manifest V3. Name "ThumbFeed - YouTube Thumbnail Grabber", version 1.0.0 |
| `extension/popup.html` | Popup UI (135 lines) |
| `extension/popup.js` | Popup logic (66 lines) |
| `extension/content.js` | Content script (2 lines, placeholder) |

## Permissions

`activeTab`, `storage`, `scripting`, host `https://*.youtube.com/*`.

## Behavior

1. On popup open, read the active tab.
2. If the URL is not `youtube.com/watch`, show a "not a YouTube video" message.
3. Read the `v` parameter and require 11 URL-safe characters.
4. Build `https://i.ytimg.com/vi/<id>/maxresdefault.jpg`.
5. Show the image, the page title without " - YouTube", and a placeholder channel name.
6. Download button opens the image in a new tab.
7. Save button appends `{ id, title, imageUrl, sourceUrl, createdAt }` to `chrome.storage.local` under `capturedThumbnails`, with a unique id.

## Limits and gaps

- Saved items never leave the browser. There is no sync to the ThumbFeed server. The web app has no import of `capturedThumbnails`.
- The channel name is always the literal string "YouTube Creator".
- `maxresdefault.jpg` is not available for every video. No fallback to `hqdefault.jpg` exists.
- No options page, no icons declared in the manifest, no store package.

## Loading it

Chrome -> Extensions -> Developer mode -> Load unpacked -> choose the `extension/` folder. `Unverified` whether a packed build exists.

## Risks if changed

The extension is independent. A change cannot break the web app. Keep the manifest host permissions narrow.
