export const THUMBFEED_GALLERY_RESOURCE_URI = 'ui://widget/thumbfeed-gallery.html';

/**
 * ChatGPT renders tool widgets only from a resource with this MIME type
 * (OpenAI Apps SDK / Skybridge). MCP Apps hosts such as Claude use
 * RESOURCE_MIME_TYPE instead, so we publish the same HTML under both URIs.
 */
export const CHATGPT_GALLERY_RESOURCE_URI = 'ui://widget/thumbfeed-gallery-chatgpt.html';
export const CHATGPT_WIDGET_MIME = 'text/html+skybridge';

export interface GalleryWidgetCspDomains {
  resourceDomains: string[];
  connectDomains: string[];
  frameDomains: string[];
}

export function buildGalleryWidgetCsp(originUrl: string): GalleryWidgetCspDomains {
  const cleanOrigin = originUrl.replace(/\/+$/, '');
  const resourceDomains = Array.from(
    new Set([cleanOrigin, 'https://i.ytimg.com', 'https://i.pinimg.com'])
  );
  const connectDomains = Array.from(new Set([cleanOrigin]));
  return {
    resourceDomains,
    connectDomains,
    frameDomains: [],
  };
}

/**
 * Generates the self-contained MCP Apps (SEP-1865) HTML gallery/detail widget.
 * Communicates over standard JSON-RPC postMessage (`ui/initialize`, `tools/call`,
 * `ui/open-link`, `ui/request-display-mode`, `ui/notifications/*`) and also
 * supports OpenAI's `window.openai` global bridge when present.
 *
 * Security notes:
 * - Never embeds API keys, OAuth tokens, or signing secrets.
 * - Renders all untrusted thumbnail text strictly via `textContent` (no innerHTML).
 * - Validates external URLs to `https:`/`http:` (or safe image `data:` fallback).
 */
export function buildThumbFeedGalleryWidgetHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="referrer" content="no-referrer" />
<title>ThumbFeed Gallery</title>
<style>
  :root {
    color-scheme: light dark;
    --bg: #fafafa;
    --surface: #ffffff;
    --surface-muted: #f3f4f6;
    --border: rgba(15, 23, 42, 0.11);
    --border-strong: rgba(15, 23, 42, 0.22);
    --text: #0f172a;
    --text-secondary: #475569;
    --text-muted: #64748b;
    --accent: #0f172a;
    --accent-fg: #ffffff;
    --note-bg: rgba(15, 23, 42, 0.04);
    --note-border: #3b82f6;
    --danger: #dc2626;
    --shadow: 0 1px 2px rgba(15, 23, 42, 0.06);
  }
  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0b0d10;
      --surface: #13161b;
      --surface-muted: #1b1f26;
      --border: rgba(255, 255, 255, 0.11);
      --border-strong: rgba(255, 255, 255, 0.24);
      --text: #f3f4f6;
      --text-secondary: #cbd5e1;
      --text-muted: #94a3b8;
      --accent: #f8fafc;
      --accent-fg: #0b0d10;
      --note-bg: rgba(255, 255, 255, 0.045);
      --note-border: #60a5fa;
      --danger: #f87171;
      --shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
    }
  }
  :root[data-theme="dark"] {
    --bg: #0b0d10;
    --surface: #13161b;
    --surface-muted: #1b1f26;
    --border: rgba(255, 255, 255, 0.11);
    --border-strong: rgba(255, 255, 255, 0.24);
    --text: #f3f4f6;
    --text-secondary: #cbd5e1;
    --text-muted: #94a3b8;
    --accent: #f8fafc;
    --accent-fg: #0b0d10;
    --note-bg: rgba(255, 255, 255, 0.045);
    --note-border: #60a5fa;
    --danger: #f87171;
    --shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    -webkit-font-smoothing: antialiased;
    line-height: 1.45;
  }
  .wrap {
    max-width: 1200px;
    margin: 0 auto;
    padding: 14px;
  }
  .topbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding-bottom: 12px;
    margin-bottom: 14px;
    border-bottom: 1px solid var(--border);
  }
  .title-group {
    min-width: 0;
    flex: 1 1 220px;
  }
  .eyebrow {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-muted);
    margin: 0 0 2px;
  }
  .heading {
    font-size: 16px;
    font-weight: 650;
    margin: 0;
    color: var(--text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .subline {
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
    margin-top: 2px;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .seg {
    display: inline-flex;
    border: 1px solid var(--border);
    border-radius: 8px;
    overflow: hidden;
    background: var(--surface);
  }
  .seg button {
    border: 0;
    background: transparent;
    color: var(--text-secondary);
    padding: 5px 9px;
    font-size: 11.5px;
    font-weight: 500;
    cursor: pointer;
  }
  .seg button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--accent-fg);
  }
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    border-radius: 8px;
    padding: 5px 10px;
    font-size: 11.5px;
    font-weight: 550;
    cursor: pointer;
    text-decoration: none;
    white-space: nowrap;
    transition: border-color 140ms ease, background-color 140ms ease;
  }
  .btn:hover:not(:disabled) {
    border-color: var(--border-strong);
    background: var(--surface-muted);
  }
  .btn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .btn-primary {
    background: var(--accent);
    color: var(--accent-fg);
    border-color: var(--accent);
  }
  .btn-primary:hover:not(:disabled) {
    opacity: 0.92;
    background: var(--accent);
  }

  /* Grid Layouts */
  .grid {
    display: grid;
    gap: 14px;
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
  .grid[data-layout="grid-2"] {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
  .grid[data-layout="compact"] {
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 10px;
  }
  @media (max-width: 780px) {
    .grid, .grid[data-layout="compact"] {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  @media (max-width: 460px) {
    .grid, .grid[data-layout="grid-2"], .grid[data-layout="compact"] {
      grid-template-columns: minmax(0, 1fr);
    }
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 10px;
    overflow: hidden;
    box-shadow: var(--shadow);
    display: flex;
    flex-direction: column;
  }
  .media-box {
    position: relative;
    width: 100%;
    background: #0a0c0f;
    overflow: hidden;
    cursor: zoom-in;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .media-box img {
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
  }
  .media-status {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 12px;
    text-align: center;
    background: var(--surface-muted);
    color: var(--text-muted);
    font-size: 12px;
  }
  .card-body {
    padding: 10px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1 1 auto;
  }
  .card-title {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--text);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .meta-line {
    font-size: 11.5px;
    color: var(--text-secondary);
    font-variant-numeric: tabular-nums;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .tags-line {
    font-size: 11px;
    color: var(--text-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .note-box {
    border-left: 2px solid var(--note-border);
    background: var(--note-bg);
    padding: 6px 8px;
    border-radius: 0 6px 6px 0;
    font-size: 11.5px;
    color: var(--text-secondary);
    margin-top: 2px;
  }
  .card-actions {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: auto;
    padding-top: 6px;
  }
  .card-actions .btn {
    padding: 4px 8px;
    font-size: 11px;
  }

  /* Single / Detail View */
  .detail-panel {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 12px;
    overflow: hidden;
    box-shadow: var(--shadow);
  }
  .detail-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.45fr) minmax(260px, 1fr);
  }
  @media (max-width: 720px) {
    .detail-grid {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .detail-media {
    background: #0a0c0f;
    display: flex;
    align-items: center;
    justify-content: center;
    min-height: 240px;
    max-height: 72vh;
    position: relative;
  }
  .detail-media img {
    width: 100%;
    height: auto;
    max-height: 72vh;
    object-fit: contain;
    display: block;
  }
  .detail-info {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 10px;
    border-left: 1px solid var(--border);
  }
  @media (max-width: 720px) {
    .detail-info {
      border-left: 0;
      border-top: 1px solid var(--border);
    }
  }
  .detail-title {
    font-size: 16px;
    font-weight: 650;
    margin: 0;
  }
  .kv-list {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px 12px;
    font-size: 12px;
  }
  .kv-label {
    color: var(--text-muted);
    font-weight: 500;
  }
  .kv-val {
    color: var(--text-secondary);
    word-break: break-word;
    font-variant-numeric: tabular-nums;
  }
  .swatches {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
  }
  .swatch {
    width: 14px;
    height: 14px;
    border-radius: 3px;
    border: 1px solid var(--border-strong);
    display: inline-block;
  }
  .footer-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 14px;
    padding-top: 12px;
    border-top: 1px solid var(--border);
    font-size: 12px;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
  .state-box {
    border: 1px dashed var(--border-strong);
    border-radius: 10px;
    padding: 28px 16px;
    text-align: center;
    color: var(--text-muted);
    font-size: 13px;
    background: var(--surface);
  }
  .status-banner {
    margin-bottom: 12px;
    padding: 8px 11px;
    border-radius: 8px;
    border: 1px solid var(--border);
    background: var(--surface);
    font-size: 12px;
    color: var(--text-secondary);
  }
  .status-banner.error {
    color: var(--danger);
    border-color: rgba(220, 38, 38, 0.35);
  }
  .lightbox {
    position: fixed;
    inset: 0;
    z-index: 9999;
    background: rgba(8, 10, 14, 0.92);
    display: none;
    flex-direction: column;
    padding: 14px;
  }
  .lightbox[data-open="true"] {
    display: flex;
  }
  .lightbox-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    color: #f8fafc;
    margin-bottom: 10px;
  }
  .lightbox-title {
    font-size: 14px;
    font-weight: 600;
    margin: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .lightbox-stage {
    flex: 1 1 auto;
    min-height: 0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .lightbox-stage img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
    border-radius: 6px;
  }
  .lightbox-bottom {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    margin-top: 10px;
    color: #cbd5e1;
    font-size: 12px;
  }
  @media (prefers-reduced-motion: reduce) {
    * { transition: none !important; animation: none !important; }
  }
</style>
</head>
<body>
<div class="wrap" id="app-root">
  <div class="topbar">
    <div class="title-group">
      <div class="eyebrow">ThumbFeed</div>
      <h1 class="heading" id="gallery-title">Thumbnail Inspirations</h1>
      <div class="subline" id="gallery-subtitle">Waiting for results...</div>
    </div>
    <div class="toolbar" id="toolbar">
      <div class="seg" id="layout-toggle" role="group" aria-label="Grid layout" style="display:none">
        <button type="button" data-layout-btn="grid-2" aria-pressed="false">2-Col</button>
        <button type="button" data-layout-btn="grid-3" aria-pressed="true">3-Col</button>
        <button type="button" data-layout-btn="compact" aria-pressed="false">Compact</button>
      </div>
      <button type="button" class="btn" id="btn-refresh" style="display:none">Refresh URLs</button>
      <button type="button" class="btn" id="btn-fullscreen">Fullscreen</button>
    </div>
  </div>

  <div id="status-banner" class="status-banner" style="display:none"></div>
  <div id="content-area">
    <div class="state-box" id="loading-box">Loading ThumbFeed thumbnails...</div>
  </div>
  <div class="footer-bar" id="footer-bar" style="display:none">
    <div id="page-summary"></div>
    <div style="display:flex;gap:6px;">
      <button type="button" class="btn" id="btn-prev" style="display:none">Previous</button>
      <button type="button" class="btn" id="btn-next" style="display:none">Next</button>
    </div>
  </div>
</div>

<div class="lightbox" id="lightbox" data-open="false" role="dialog" aria-modal="true" aria-label="Thumbnail preview">
  <div class="lightbox-top">
    <h2 class="lightbox-title" id="lb-title"></h2>
    <div style="display:flex;gap:6px;">
      <button type="button" class="btn" id="lb-prev">Prev</button>
      <button type="button" class="btn" id="lb-next">Next</button>
      <button type="button" class="btn btn-primary" id="lb-close">Close</button>
    </div>
  </div>
  <div class="lightbox-stage">
    <img id="lb-img" alt="" referrerpolicy="no-referrer" />
  </div>
  <div class="lightbox-bottom">
    <div id="lb-meta"></div>
    <div style="display:flex;gap:6px;" id="lb-actions"></div>
  </div>
</div>

<script>
(function () {
  var state = {
    mode: 'gallery',
    galleryTitle: 'Thumbnail Inspirations',
    layout: 'grid-3',
    page: 0,
    pageSize: 12,
    totalCount: 0,
    items: [],
    allIds: [],
    notesMap: {},
    selectedIndex: null,
    displayMode: 'inline',
    initialized: false,
    loading: true,
    error: null,
    notice: null,
    inlineDetailItem: null
  };

  var nextRpcId = 1;
  var pendingRpc = new Map();
  var fallbackDataCache = new Map();

  function safeUrl(raw) {
    if (!raw || typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    if (/^data:image\\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(trimmed)) {
      return trimmed;
    }
    try {
      var u = new URL(trimmed);
      if (u.protocol === 'https:' || u.protocol === 'http:') return u.toString();
    } catch (e) {}
    return null;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function postToHost(msg) {
    try {
      if (window.parent && window.parent !== window) {
        window.parent.postMessage(msg, '*');
      } else if (window.opener) {
        window.opener.postMessage(msg, '*');
      }
    } catch (e) {}
  }

  function rpcRequest(method, params) {
    var id = nextRpcId++;
    return new Promise(function (resolve, reject) {
      var timer = window.setTimeout(function () {
        if (pendingRpc.has(id)) {
          pendingRpc.delete(id);
          reject(new Error('Host RPC timeout: ' + method));
        }
      }, 12000);
      pendingRpc.set(id, {
        resolve: function (val) {
          window.clearTimeout(timer);
          resolve(val);
        },
        reject: function (err) {
          window.clearTimeout(timer);
          reject(err);
        }
      });
      postToHost({ jsonrpc: '2.0', id: id, method: method, params: params || {} });
    });
  }

  function rpcNotify(method, params) {
    postToHost({ jsonrpc: '2.0', method: method, params: params || {} });
  }

  function callServerTool(name, args) {
    if (window.openai && typeof window.openai.callTool === 'function') {
      return window.openai.callTool(name, args);
    }
    return rpcRequest('tools/call', { name: name, arguments: args || {} });
  }

  function openExternalLink(url) {
    var safe = safeUrl(url);
    if (!safe) return;
    if (window.openai && typeof window.openai.openExternal === 'function') {
      try {
        window.openai.openExternal({ href: safe });
        return;
      } catch (e) {}
    }
    if (state.initialized) {
      rpcRequest('ui/open-link', { url: safe }).catch(function () {
        window.open(safe, '_blank', 'noopener,noreferrer');
      });
    } else {
      window.open(safe, '_blank', 'noopener,noreferrer');
    }
  }

  function applyHostContext(ctx) {
    if (!ctx || typeof ctx !== 'object') return;
    if (ctx.theme === 'dark' || ctx.theme === 'light') {
      document.documentElement.setAttribute('data-theme', ctx.theme);
    }
    if (ctx.displayMode === 'fullscreen' || ctx.displayMode === 'inline' || ctx.displayMode === 'pip') {
      state.displayMode = ctx.displayMode;
      var fsBtn = document.getElementById('btn-fullscreen');
      if (fsBtn) fsBtn.textContent = ctx.displayMode === 'fullscreen' ? 'Exit Fullscreen' : 'Fullscreen';
    }
    if (ctx.styles && ctx.styles.variables && typeof ctx.styles.variables === 'object') {
      Object.keys(ctx.styles.variables).forEach(function (k) {
        if (k.indexOf('--') === 0 && typeof ctx.styles.variables[k] === 'string') {
          document.documentElement.style.setProperty(k, ctx.styles.variables[k]);
        }
      });
    }
  }

  function extractPayloadFromResult(result) {
    if (!result || typeof result !== 'object') return null;
    if (result.structuredContent && typeof result.structuredContent === 'object') {
      return result.structuredContent;
    }
    if (Array.isArray(result.content)) {
      for (var i = 0; i < result.content.length; i++) {
        var c = result.content[i];
        if (c && c.type === 'text' && typeof c.text === 'string') {
          try {
            var parsed = JSON.parse(c.text);
            if (parsed && typeof parsed === 'object') return parsed;
          } catch (e) {}
        }
      }
    }
    if (Array.isArray(result.items) || result.mode) return result;
    return null;
  }

  function ingestPayload(payload) {
    if (!payload || typeof payload !== 'object') return;
    state.loading = false;
    state.error = null;
    state.inlineDetailItem = null;
    if (payload.mode === 'detail' || payload.mode === 'gallery') {
      state.mode = payload.mode;
    } else if (Array.isArray(payload.items) && payload.items.length === 1 && !payload.allIds) {
      state.mode = 'detail';
    } else {
      state.mode = 'gallery';
    }
    if (typeof payload.galleryTitle === 'string' && payload.galleryTitle) {
      state.galleryTitle = payload.galleryTitle;
    } else if (state.mode === 'detail' && Array.isArray(payload.items) && payload.items[0]) {
      state.galleryTitle = payload.items[0].title || 'Thumbnail Preview';
    } else {
      state.galleryTitle = 'Thumbnail Inspirations';
    }
    if (payload.layout === 'grid-2' || payload.layout === 'grid-3' || payload.layout === 'compact') {
      state.layout = payload.layout;
    }
    state.page = typeof payload.page === 'number' ? payload.page : 0;
    state.pageSize = typeof payload.pageSize === 'number' ? payload.pageSize : 12;
    state.items = Array.isArray(payload.items) ? payload.items : [];
    state.totalCount = typeof payload.totalCount === 'number' ? payload.totalCount : state.items.length;
    state.allIds = Array.isArray(payload.allIds) ? payload.allIds : state.items.map(function (it) { return it.id; });
    state.notesMap = (payload.notesMap && typeof payload.notesMap === 'object') ? payload.notesMap : {};
    render();
  }

  function showNotice(msg, isError) {
    state.notice = msg ? { text: msg, isError: Boolean(isError) } : null;
    var banner = document.getElementById('status-banner');
    if (!banner) return;
    if (!state.notice) {
      banner.style.display = 'none';
      banner.textContent = '';
      banner.className = 'status-banner';
    } else {
      banner.style.display = 'block';
      banner.textContent = state.notice.text;
      banner.className = state.notice.isError ? 'status-banner error' : 'status-banner';
    }
  }

  async function refreshVisibleUrls() {
    var ids = state.items.map(function (it) { return it.id; }).filter(Boolean);
    if (ids.length === 0) return;
    showNotice('Refreshing signed image URLs...', false);
    try {
      var res = await callServerTool('refresh_thumbnail_urls', { ids: ids });
      var payload = extractPayloadFromResult(res);
      if (payload && Array.isArray(payload.items)) {
        var byId = new Map();
        payload.items.forEach(function (it) { byId.set(it.id, it); });
        state.items = state.items.map(function (it) {
          var fresh = byId.get(it.id);
          if (!fresh) return it;
          return Object.assign({}, it, {
            previewUrl: fresh.previewUrl || it.previewUrl,
            previewFallbackUrl: fresh.previewFallbackUrl || it.previewFallbackUrl,
            originalImageUrl: fresh.originalImageUrl || it.originalImageUrl
          });
        });
        showNotice('Signed image URLs refreshed.', false);
        window.setTimeout(function () { showNotice(null); }, 2500);
        render();
      } else {
        showNotice('Could not refresh image URLs.', true);
      }
    } catch (err) {
      showNotice(err && err.message ? err.message : 'Refresh failed.', true);
    }
  }

  async function recoverImageWithTool(item, imgEl, statusEl) {
    if (fallbackDataCache.has(item.id)) {
      imgEl.src = fallbackDataCache.get(item.id);
      return;
    }
    var attempt = Number(imgEl.dataset.attempt || '0');
    if (attempt === 0 && item.previewFallbackUrl && imgEl.src !== item.previewFallbackUrl) {
      imgEl.dataset.attempt = '1';
      var fb = safeUrl(item.previewFallbackUrl);
      if (fb) {
        imgEl.src = fb;
        return;
      }
    }
    if (attempt < 2) {
      imgEl.dataset.attempt = '2';
      try {
        var res = await callServerTool('refresh_thumbnail_urls', { ids: [item.id] });
        var payload = extractPayloadFromResult(res);
        var fresh = payload && Array.isArray(payload.items) && payload.items[0];
        if (fresh && fresh.previewUrl && fresh.previewUrl !== imgEl.src) {
          item.previewUrl = fresh.previewUrl;
          item.previewFallbackUrl = fresh.previewFallbackUrl || item.previewFallbackUrl;
          imgEl.src = safeUrl(fresh.previewUrl) || '';
          return;
        }
      } catch (e) {}
    }
    if (attempt < 3) {
      imgEl.dataset.attempt = '3';
      try {
        var imgRes = await callServerTool('get_thumbnail_image', {
          id: item.id,
          quality: 'preview',
          format: 'jpeg'
        });
        if (imgRes && Array.isArray(imgRes.content)) {
          for (var i = 0; i < imgRes.content.length; i++) {
            var block = imgRes.content[i];
            if (block && block.type === 'image' && typeof block.data === 'string' && block.mimeType) {
              var dataUri = 'data:' + block.mimeType + ';base64,' + block.data;
              fallbackDataCache.set(item.id, dataUri);
              imgEl.src = dataUri;
              return;
            }
          }
        }
      } catch (e) {}
    }
    if (statusEl) {
      statusEl.style.display = 'flex';
    }
  }

  async function downloadThumbnail(item, btn) {
    var targetUrl = safeUrl(item.originalImageUrl || item.previewUrl || item.previewFallbackUrl);
    var origLabel = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Downloading...';
    var cleanName = (item.title || 'thumbnail')
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'thumbnail';
    try {
      if (targetUrl && targetUrl.indexOf('data:') !== 0) {
        var resp = await fetch(targetUrl);
        if (resp.ok) {
          var blob = await resp.blob();
          var ext = (blob.type && blob.type.split('/')[1]) || 'jpg';
          if (ext === 'jpeg') ext = 'jpg';
          var objUrl = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = objUrl;
          a.download = cleanName + '.' + ext;
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(function () { URL.revokeObjectURL(objUrl); }, 2000);
          return;
        }
      }
      throw new Error('Direct download unavailable');
    } catch (e) {
      try {
        var quality = item.originalImageUrl ? 'original' : 'preview';
        var toolRes = await callServerTool('get_thumbnail_image', {
          id: item.id,
          quality: quality,
          format: 'jpeg'
        });
        var imgBlock = toolRes && Array.isArray(toolRes.content)
          ? toolRes.content.find(function (b) { return b && b.type === 'image' && b.data; })
          : null;
        if (imgBlock) {
          var a2 = document.createElement('a');
          a2.href = 'data:' + (imgBlock.mimeType || 'image/jpeg') + ';base64,' + imgBlock.data;
          a2.download = cleanName + '.jpg';
          document.body.appendChild(a2);
          a2.click();
          a2.remove();
          return;
        }
      } catch (e2) {}
      if (targetUrl) openExternalLink(targetUrl);
    } finally {
      btn.disabled = false;
      btn.textContent = origLabel;
    }
  }

  function createImageElement(item, onClickOpen) {
    var box = el('div', 'media-box');
    var w = Number(item.width) || 16;
    var h = Number(item.height) || 9;
    box.style.aspectRatio = w + ' / ' + h;

    var img = document.createElement('img');
    img.alt = item.title || 'Thumbnail';
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    var primarySrc = safeUrl(item.previewUrl || item.previewFallbackUrl || item.originalImageUrl);

    var status = el('div', 'media-status');
    status.style.display = 'none';
    status.appendChild(el('div', null, 'Preview image could not load in this view.'));
    var retryBtn = el('button', 'btn', 'Retry');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', function (ev) {
      ev.stopPropagation();
      status.style.display = 'none';
      img.dataset.attempt = '0';
      recoverImageWithTool(item, img, status);
    });
    status.appendChild(retryBtn);

    img.addEventListener('load', function () {
      status.style.display = 'none';
    });
    img.addEventListener('error', function () {
      recoverImageWithTool(item, img, status);
    });

    if (primarySrc) {
      img.src = primarySrc;
    } else {
      recoverImageWithTool(item, img, status);
    }

    box.addEventListener('click', onClickOpen);
    box.appendChild(img);
    box.appendChild(status);
    return box;
  }

  function createActionButtons(item, includeEnlarge, index) {
    var wrap = el('div', 'card-actions');
    if (includeEnlarge) {
      var zoomBtn = el('button', 'btn', 'Inspect');
      zoomBtn.type = 'button';
      zoomBtn.addEventListener('click', function () { openLightbox(index); });
      wrap.appendChild(zoomBtn);
    }
    if (safeUrl(item.thumbFeedUrl)) {
      var tfBtn = el('button', 'btn', 'Open in ThumbFeed');
      tfBtn.type = 'button';
      tfBtn.addEventListener('click', function () { openExternalLink(item.thumbFeedUrl); });
      wrap.appendChild(tfBtn);
    }
    if (safeUrl(item.sourceUrl)) {
      var ytBtn = el('button', 'btn', 'Source');
      ytBtn.type = 'button';
      ytBtn.addEventListener('click', function () { openExternalLink(item.sourceUrl); });
      wrap.appendChild(ytBtn);
    }
    var dlBtn = el('button', 'btn', 'Download');
    dlBtn.type = 'button';
    dlBtn.addEventListener('click', function () { downloadThumbnail(item, dlBtn); });
    wrap.appendChild(dlBtn);
    return wrap;
  }

  function renderDetailView(item, allowBack) {
    var panel = el('div', 'detail-panel');
    var grid = el('div', 'detail-grid');

    var mediaWrap = el('div', 'detail-media');
    var img = document.createElement('img');
    img.alt = item.title || 'Thumbnail';
    img.referrerPolicy = 'no-referrer';
    var bestUrl = safeUrl(item.originalImageUrl || item.previewUrl || item.previewFallbackUrl);
    var status = el('div', 'media-status');
    status.style.display = 'none';
    status.appendChild(el('div', null, 'Image unavailable or expired.'));
    var retryBtn = el('button', 'btn', 'Reload Image');
    retryBtn.type = 'button';
    retryBtn.addEventListener('click', function () {
      status.style.display = 'none';
      img.dataset.attempt = '0';
      recoverImageWithTool(item, img, status);
    });
    status.appendChild(retryBtn);

    img.addEventListener('load', function () { status.style.display = 'none'; });
    img.addEventListener('error', function () { recoverImageWithTool(item, img, status); });
    if (bestUrl) img.src = bestUrl; else recoverImageWithTool(item, img, status);

    mediaWrap.appendChild(img);
    mediaWrap.appendChild(status);

    var info = el('div', 'detail-info');
    if (allowBack) {
      var backRow = el('div');
      var backBtn = el('button', 'btn', 'Back to Gallery');
      backBtn.type = 'button';
      backBtn.addEventListener('click', function () {
        state.inlineDetailItem = null;
        render();
      });
      backRow.appendChild(backBtn);
      info.appendChild(backRow);
    }

    info.appendChild(el('h2', 'detail-title', item.title || 'Untitled Thumbnail'));
    if (item.note) {
      info.appendChild(el('div', 'note-box', item.note));
    }

    var kv = el('div', 'kv-list');
    function addKv(label, valueNodeOrText) {
      if (!valueNodeOrText) return;
      kv.appendChild(el('div', 'kv-label', label));
      if (typeof valueNodeOrText === 'string') {
        kv.appendChild(el('div', 'kv-val', valueNodeOrText));
      } else {
        var holder = el('div', 'kv-val');
        holder.appendChild(valueNodeOrText);
        kv.appendChild(holder);
      }
    }
    addKv('Creator', item.creator || null);
    addKv('Category', item.niche || null);
    addKv('Views', item.viewsEstimate || null);
    if (item.width && item.height) addKv('Dimensions', item.width + ' x ' + item.height);
    if (Array.isArray(item.styles) && item.styles.length) addKv('Styles', item.styles.join(' · '));
    if (Array.isArray(item.tags) && item.tags.length) addKv('Tags', item.tags.slice(0, 12).join(' · '));
    if (Array.isArray(item.colors) && item.colors.length) {
      var sw = el('div', 'swatches');
      item.colors.slice(0, 8).forEach(function (hex) {
        if (typeof hex === 'string' && /^#[0-9a-f]{3,8}$/i.test(hex.trim())) {
          var box = el('span', 'swatch');
          box.style.backgroundColor = hex.trim();
          box.title = hex.trim();
          sw.appendChild(box);
        }
      });
      if (sw.childNodes.length > 0) addKv('Palette', sw);
    }
    if (item.ocrText) addKv('Text in Image', item.ocrText);
    if (item.breakdownNotes) addKv('Notes', item.breakdownNotes);

    info.appendChild(kv);
    info.appendChild(createActionButtons(item, false, 0));

    grid.appendChild(mediaWrap);
    grid.appendChild(info);
    panel.appendChild(grid);
    return panel;
  }

  function render() {
    var titleEl = document.getElementById('gallery-title');
    var subEl = document.getElementById('gallery-subtitle');
    var area = document.getElementById('content-area');
    var layoutToggle = document.getElementById('layout-toggle');
    var refreshBtn = document.getElementById('btn-refresh');
    var footer = document.getElementById('footer-bar');
    var pageSummary = document.getElementById('page-summary');
    var prevBtn = document.getElementById('btn-prev');
    var nextBtn = document.getElementById('btn-next');

    area.textContent = '';

    if (state.loading) {
      titleEl.textContent = state.galleryTitle;
      subEl.textContent = 'Fetching ThumbFeed thumbnails...';
      area.appendChild(el('div', 'state-box', 'Loading ThumbFeed thumbnails...'));
      layoutToggle.style.display = 'none';
      refreshBtn.style.display = 'none';
      footer.style.display = 'none';
      return;
    }

    if (state.error) {
      titleEl.textContent = state.galleryTitle;
      subEl.textContent = 'Error loading thumbnails';
      area.appendChild(el('div', 'state-box', state.error));
      layoutToggle.style.display = 'none';
      footer.style.display = 'none';
      return;
    }

    if (!state.items.length) {
      titleEl.textContent = state.galleryTitle;
      subEl.textContent = '0 thumbnails';
      area.appendChild(el('div', 'state-box', 'No matching thumbnails were found.'));
      layoutToggle.style.display = 'none';
      refreshBtn.style.display = 'none';
      footer.style.display = 'none';
      return;
    }

    refreshBtn.style.display = 'inline-flex';

    if (state.inlineDetailItem) {
      titleEl.textContent = state.inlineDetailItem.title || 'Thumbnail Preview';
      subEl.textContent = [state.inlineDetailItem.creator, state.inlineDetailItem.niche, state.inlineDetailItem.viewsEstimate].filter(Boolean).join(' · ') || 'Thumbnail details';
      layoutToggle.style.display = 'none';
      footer.style.display = 'none';
      area.appendChild(renderDetailView(state.inlineDetailItem, true));
      return;
    }

    if (state.mode === 'detail' && state.items.length === 1) {
      var single = state.items[0];
      titleEl.textContent = single.title || 'Thumbnail Preview';
      subEl.textContent = [single.creator, single.niche, single.viewsEstimate].filter(Boolean).join(' · ') || 'Single thumbnail preview';
      layoutToggle.style.display = 'none';
      footer.style.display = 'none';
      area.appendChild(renderDetailView(single, false));
      return;
    }

    // Gallery Grid Mode
    titleEl.textContent = state.galleryTitle;
    subEl.textContent = state.totalCount + ' thumbnail' + (state.totalCount === 1 ? '' : 's') + (state.totalCount > state.items.length ? ' (showing page ' + (state.page + 1) + ')' : '');
    layoutToggle.style.display = 'inline-flex';
    Array.prototype.forEach.call(layoutToggle.querySelectorAll('button[data-layout-btn]'), function (btn) {
      btn.setAttribute('aria-pressed', btn.getAttribute('data-layout-btn') === state.layout ? 'true' : 'false');
    });

    var grid = el('div', 'grid');
    grid.setAttribute('data-layout', state.layout);

    state.items.forEach(function (item, idx) {
      var card = el('article', 'card');
      card.appendChild(createImageElement(item, function () { openLightbox(idx); }));

      var body = el('div', 'card-body');
      var h3 = el('h3', 'card-title', item.title || 'Untitled Thumbnail');
      h3.style.cursor = 'pointer';
      h3.addEventListener('click', function () {
        state.inlineDetailItem = item;
        render();
      });
      body.appendChild(h3);

      var primaryMeta = [item.creator, item.viewsEstimate ? item.viewsEstimate + ' views' : null, item.niche].filter(Boolean).join(' · ');
      if (primaryMeta) body.appendChild(el('div', 'meta-line', primaryMeta));

      var tagParts = [];
      if (Array.isArray(item.styles) && item.styles.length) tagParts = tagParts.concat(item.styles.slice(0, 2));
      if (Array.isArray(item.tags) && item.tags.length) tagParts = tagParts.concat(item.tags.slice(0, 3));
      if (tagParts.length) body.appendChild(el('div', 'tags-line', tagParts.join(' · ')));

      if (item.note) body.appendChild(el('div', 'note-box', item.note));

      body.appendChild(createActionButtons(item, true, idx));
      card.appendChild(body);
      grid.appendChild(card);
    });

    area.appendChild(grid);

    var totalPages = Math.max(1, Math.ceil(state.totalCount / Math.max(1, state.pageSize)));
    if (totalPages > 1) {
      footer.style.display = 'flex';
      pageSummary.textContent = 'Page ' + (state.page + 1) + ' of ' + totalPages + ' (' + state.totalCount + ' total)';
      prevBtn.style.display = state.page > 0 ? 'inline-flex' : 'none';
      nextBtn.style.display = state.page + 1 < totalPages ? 'inline-flex' : 'none';
    } else {
      footer.style.display = 'none';
    }
  }

  function openLightbox(index) {
    if (index < 0 || index >= state.items.length) return;
    state.selectedIndex = index;
    var item = state.items[index];
    var lb = document.getElementById('lightbox');
    var img = document.getElementById('lb-img');
    var title = document.getElementById('lb-title');
    var meta = document.getElementById('lb-meta');
    var actions = document.getElementById('lb-actions');

    title.textContent = item.title || 'Thumbnail Preview';
    meta.textContent = [item.creator, item.niche, item.viewsEstimate ? item.viewsEstimate + ' views' : null, item.note].filter(Boolean).join(' · ');
    img.dataset.attempt = '0';
    img.src = safeUrl(item.originalImageUrl || item.previewUrl || item.previewFallbackUrl) || '';
    img.onerror = function () { recoverImageWithTool(item, img, null); };

    actions.textContent = '';
    if (safeUrl(item.thumbFeedUrl)) {
      var tf = el('button', 'btn', 'Open in ThumbFeed');
      tf.type = 'button';
      tf.addEventListener('click', function () { openExternalLink(item.thumbFeedUrl); });
      actions.appendChild(tf);
    }
    if (safeUrl(item.sourceUrl)) {
      var yt = el('button', 'btn', 'Source');
      yt.type = 'button';
      yt.addEventListener('click', function () { openExternalLink(item.sourceUrl); });
      actions.appendChild(yt);
    }
    var dl = el('button', 'btn btn-primary', 'Download');
    dl.type = 'button';
    dl.addEventListener('click', function () { downloadThumbnail(item, dl); });
    actions.appendChild(dl);

    document.getElementById('lb-prev').disabled = index <= 0;
    document.getElementById('lb-next').disabled = index >= state.items.length - 1;
    lb.setAttribute('data-open', 'true');
  }

  function closeLightbox() {
    state.selectedIndex = null;
    document.getElementById('lightbox').setAttribute('data-open', 'false');
  }

  async function goToPage(targetPage) {
    if (!state.allIds.length) return;
    showNotice('Loading page ' + (targetPage + 1) + '...', false);
    try {
      var res = await callServerTool('show_thumbnail_gallery', {
        ids: state.allIds,
        title: state.galleryTitle,
        notes: state.notesMap,
        layout: state.layout,
        page: targetPage,
        pageSize: state.pageSize
      });
      var payload = extractPayloadFromResult(res);
      showNotice(null);
      if (payload) ingestPayload(payload);
    } catch (err) {
      showNotice(err && err.message ? err.message : 'Failed to load page.', true);
    }
  }

  // Event listeners
  document.getElementById('layout-toggle').addEventListener('click', function (ev) {
    var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-layout-btn]') : null;
    if (!btn) return;
    state.layout = btn.getAttribute('data-layout-btn') || 'grid-3';
    render();
  });

  document.getElementById('btn-refresh').addEventListener('click', refreshVisibleUrls);
  document.getElementById('btn-prev').addEventListener('click', function () {
    if (state.page > 0) goToPage(state.page - 1);
  });
  document.getElementById('btn-next').addEventListener('click', function () {
    goToPage(state.page + 1);
  });

  document.getElementById('btn-fullscreen').addEventListener('click', function () {
    var nextMode = state.displayMode === 'fullscreen' ? 'inline' : 'fullscreen';
    if (window.openai && typeof window.openai.requestDisplayMode === 'function') {
      window.openai.requestDisplayMode({ mode: nextMode }).catch(function () {});
    } else {
      rpcRequest('ui/request-display-mode', { mode: nextMode }).then(function (res) {
        if (res && res.mode) applyHostContext({ displayMode: res.mode });
      }).catch(function () {});
    }
  });

  document.getElementById('lb-close').addEventListener('click', closeLightbox);
  document.getElementById('lb-prev').addEventListener('click', function () {
    if (typeof state.selectedIndex === 'number' && state.selectedIndex > 0) {
      openLightbox(state.selectedIndex - 1);
    }
  });
  document.getElementById('lb-next').addEventListener('click', function () {
    if (typeof state.selectedIndex === 'number' && state.selectedIndex + 1 < state.items.length) {
      openLightbox(state.selectedIndex + 1);
    }
  });
  window.addEventListener('keydown', function (ev) {
    if (document.getElementById('lightbox').getAttribute('data-open') !== 'true') return;
    if (ev.key === 'Escape') closeLightbox();
    if (ev.key === 'ArrowLeft' && state.selectedIndex > 0) openLightbox(state.selectedIndex - 1);
    if (ev.key === 'ArrowRight' && state.selectedIndex + 1 < state.items.length) openLightbox(state.selectedIndex + 1);
  });

  // Incoming host postMessage handler
  window.addEventListener('message', function (ev) {
    var msg = ev.data;
    if (!msg || typeof msg !== 'object') return;

    if (msg.id !== undefined && pendingRpc.has(msg.id)) {
      var p = pendingRpc.get(msg.id);
      pendingRpc.delete(msg.id);
      if (msg.error) p.reject(new Error(msg.error.message || 'Host RPC error'));
      else p.resolve(msg.result);
      return;
    }

    if (msg.method === 'ui/notifications/host-context-changed' && msg.params) {
      applyHostContext(msg.params);
    } else if (msg.method === 'ui/notifications/tool-input' || msg.method === 'ui/notifications/tool-input-partial') {
      if (msg.params && msg.params.arguments && msg.params.arguments.title) {
        state.galleryTitle = String(msg.params.arguments.title);
        document.getElementById('gallery-title').textContent = state.galleryTitle;
      }
    } else if (msg.method === 'ui/notifications/tool-result' && msg.params) {
      var payload = extractPayloadFromResult(msg.params);
      if (payload) ingestPayload(payload);
    } else if (msg.method === 'ui/notifications/tool-cancelled') {
      state.loading = false;
      state.error = (msg.params && msg.params.reason) || 'Tool call cancelled.';
      render();
    } else if (msg.method === 'ui/resource-teardown' && msg.id !== undefined) {
      postToHost({ jsonrpc: '2.0', id: msg.id, result: {} });
    }
  });

  // OpenAI Apps SDK compatibility listener if embedded via window.openai
  window.addEventListener('openai:set_globals', function () {
    if (window.openai && window.openai.theme) {
      applyHostContext({ theme: window.openai.theme });
    }
    if (window.openai && window.openai.toolOutput) {
      var payload = extractPayloadFromResult(window.openai.toolOutput);
      if (payload) ingestPayload(payload);
    }
  });

  if (window.openai && window.openai.theme) {
    applyHostContext({ theme: window.openai.theme });
  }
  if (window.openai && window.openai.toolOutput) {
    var initialPayload = extractPayloadFromResult(window.openai.toolOutput);
    if (initialPayload) ingestPayload(initialPayload);
  }

  // Report intrinsic height smoothly via ResizeObserver
  var lastW = 0;
  var lastH = 0;
  var resizeScheduled = false;
  function sendSize() {
    resizeScheduled = false;
    var rect = document.documentElement.getBoundingClientRect();
    var w = Math.ceil(rect.width);
    var h = Math.ceil(document.documentElement.scrollHeight);
    if (w !== lastW || h !== lastH) {
      lastW = w;
      lastH = h;
      rpcNotify('ui/notifications/size-changed', { width: w, height: h });
      if (window.openai && typeof window.openai.notifyIntrinsicHeight === 'function') {
        try { window.openai.notifyIntrinsicHeight(h); } catch (e) {}
      }
    }
  }
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(function () {
      if (!resizeScheduled) {
        resizeScheduled = true;
        window.requestAnimationFrame(sendSize);
      }
    }).observe(document.documentElement);
  }

  // Handshake with MCP Apps host
  rpcRequest('ui/initialize', {
    protocolVersion: '2026-01-26',
    appInfo: { name: 'thumbfeed-gallery', version: '1.0.0' },
    appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] }
  }).then(function (res) {
    state.initialized = true;
    if (res && res.hostContext) applyHostContext(res.hostContext);
    rpcNotify('ui/notifications/initialized', {});
    sendSize();
  }).catch(function () {
    // Host may inject data via window.openai or postMessage notifications directly
    sendSize();
  });
})();
</script>
</body>
</html>`;
}
