import { McpServer, ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import {
  registerAppResource,
  registerAppTool,
  RESOURCE_MIME_TYPE,
} from '@modelcontextprotocol/ext-apps/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { z } from 'zod';
import {
  McpAuthContext,
  McpPermission,
  McpToolCatalogEntry,
} from './mcpTypes';
import {
  bulkUpdateGalleryItems,
  findDuplicateThumbnails,
  getGalleryAndStorageStats,
  getGalleryFacetsSnapshot,
  getGalleryItemById,
  getGalleryItemsByIds,
  getTrashedThumbnails,
  moveThumbnailsToTrash,
  queryGalleryPage,
  restoreThumbnailsFromTrash,
  updateGalleryItemMetadata,
} from './galleryService';
import {
  createUserBoard,
  deleteUserBoard,
  getUserBoards,
  organizeBoardThumbnails,
  updateUserBoard,
} from './boardsService';
import {
  addCategoryToList,
  getCategoriesCached,
  removeCategorySafely,
  renameCategoryEverywhere,
} from './categoriesService';
import {
  MAX_MCP_UPLOAD_IMAGE_BYTES,
  processAndUploadThumbnails,
  uploadItemSchema,
} from './thumbnailUploadService';
import {
  extractPinterestPins,
  extractYouTubeChannelOrVideo,
  extractYouTubeVideoId,
  fetchYouTubeVideoDetailsBatch,
} from './extractorsService';
import { extractR2KeyFromUrl, getR2Client, getR2Config, isR2Configured } from './r2';
import { buildSignedMediaPath, buildSignedMediaPreviewPath } from './mcpMediaTokens';
import {
  buildGalleryWidgetCsp,
  buildThumbFeedGalleryWidgetHtml,
  CHATGPT_GALLERY_RESOURCE_URI,
  CHATGPT_WIDGET_MIME,
  THUMBFEED_GALLERY_RESOURCE_URI,
} from './mcpGalleryWidget';
import { recordMcpAuditLog, updateMcpSettings } from './mcpStore';
import { isSafeExternalHttpUrl } from './urlSafety';
import { readResponseBufferWithLimit, safeExternalFetch } from './ssrfFetch';
import { ColorFamily } from './colorFamilies';
import { ThumbnailItem, VisualStyle } from './types';
import { doesThumbnailMatchSearch } from './searchMatch';

export const MCP_TOOL_CATALOG: McpToolCatalogEntry[] = [
  {
    name: 'list_thumbnails',
    title: 'List Thumbnails',
    description: 'Browse and filter thumbnails or posters with pagination, niche, style, color family, creator, favorite, and sort options.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'search_thumbnails',
    title: 'Search Thumbnails',
    description: 'Search thumbnails by keyword across title, tags, niche, creator, and OCR text, optionally scoped to a collection.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'get_thumbnail',
    title: 'Get Thumbnail Metadata',
    description: 'Retrieve complete metadata for a thumbnail by ID, including a short-lived original image URL when permitted.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'get_thumbnail_image',
    title: 'Get Thumbnail Image',
    description: 'Fetch an optimized JPEG, PNG, or WebP preview or full-resolution image block with accurate dimensions for visual analysis.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'get_thumbnail_images',
    title: 'Batch Get Thumbnail Images',
    description: 'Fetch lightweight image content blocks and metadata for up to 8 thumbnails at once for visual comparison.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'show_thumbnail_gallery',
    title: 'Show Interactive Thumbnail Gallery',
    description: 'Display selected thumbnails directly in chat via the interactive ThumbFeed MCP Apps gallery UI.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'show_thumbnail',
    title: 'Show Thumbnail Preview Card',
    description: 'Display a single thumbnail in an enlarged interactive detail card with metadata and quick links.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'refresh_thumbnail_urls',
    title: 'Refresh Signed Thumbnail URLs',
    description: 'Re-mint fresh short-lived signed preview/original image URLs for thumbnails displayed in an interactive gallery.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'upload_thumbnail',
    title: 'Upload Thumbnail',
    description: 'Upload a new thumbnail or poster from a safe HTTPS URL, YouTube video ID/URL, or bounded base64 image data.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:upload'],
    readOnly: false,
  },
  {
    name: 'update_thumbnail',
    title: 'Edit Thumbnail Metadata',
    description: 'Edit title, creator, niche, tags, visual styles, view estimate, OCR text, breakdown notes, emotion, or favorite status.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:edit'],
    readOnly: false,
  },
  {
    name: 'toggle_favorite',
    title: 'Toggle Favorite',
    description: 'Mark or unmark one or more thumbnails as favorites.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:edit'],
    readOnly: false,
  },
  {
    name: 'bulk_update_thumbnails',
    title: 'Bulk Update Thumbnails',
    description: 'Apply niche, tag additions/removals, styles, favorite status, or collection assignments across multiple thumbnails.',
    category: 'thumbnails',
    requiredPermissions: ['bulk:execute'],
    readOnly: false,
  },
  {
    name: 'trash_thumbnails',
    title: 'Move Thumbnails to Trash',
    description: 'Soft-delete one or more thumbnails to Trash without destroying stored image files (reversible via restore_thumbnails).',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:trash'],
    readOnly: false,
  },
  {
    name: 'list_trash',
    title: 'List Trashed Thumbnails',
    description: 'View thumbnails currently in Trash along with deletion timestamps.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'restore_thumbnails',
    title: 'Restore Thumbnails from Trash',
    description: 'Restore soft-deleted thumbnails from Trash back into the active gallery.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:restore'],
    readOnly: false,
  },
  {
    name: 'find_duplicate_thumbnails',
    title: 'Find Duplicate Thumbnails',
    description: 'Scan the gallery for duplicate items by image hash, fingerprint, URL, or matching title and creator.',
    category: 'thumbnails',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'list_collections',
    title: 'List Collections (Boards)',
    description: 'List all saved collections/boards belonging to the API key owner.',
    category: 'collections',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'get_collection',
    title: 'Get Collection Details',
    description: 'Retrieve a collection and its thumbnail items by collection ID.',
    category: 'collections',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'create_collection',
    title: 'Create Collection',
    description: 'Create a new personal collection board with optional description, theme, and initial thumbnails.',
    category: 'collections',
    requiredPermissions: ['collections:manage'],
    readOnly: false,
  },
  {
    name: 'update_collection',
    title: 'Update Collection',
    description: 'Rename a collection or update its description and color theme.',
    category: 'collections',
    requiredPermissions: ['collections:manage'],
    readOnly: false,
  },
  {
    name: 'delete_collection',
    title: 'Delete Collection',
    description: 'Delete a collection board (keeps the underlying thumbnails in the main gallery).',
    category: 'collections',
    requiredPermissions: ['collections:manage'],
    readOnly: false,
  },
  {
    name: 'organize_collection_thumbnails',
    title: 'Organize Collection Thumbnails',
    description: 'Add, remove, replace, or move thumbnails between your collections.',
    category: 'collections',
    requiredPermissions: ['collections:manage'],
    readOnly: false,
  },
  {
    name: 'manage_categories',
    title: 'Manage Categories & Tags',
    description: 'List categories with item counts, or add, rename, and safely remove categories.',
    category: 'collections',
    requiredPermissions: ['thumbnails:read'],
    readOnly: false,
  },
  {
    name: 'extract_youtube_info',
    title: 'Extract YouTube Video / Channel Info',
    description: 'Fetch metadata and thumbnail URLs from a YouTube video ID/URL or extract long-form videos from a channel.',
    category: 'discovery',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'extract_pinterest_pins',
    title: 'Extract Pinterest Pins',
    description: 'Extract clean pin titles and high-res image URLs from safe Pinterest links.',
    category: 'discovery',
    requiredPermissions: ['thumbnails:read'],
    readOnly: true,
  },
  {
    name: 'get_app_stats',
    title: 'Get Application & Storage Statistics',
    description: 'Retrieve library metrics, category/tag facets, color library breakdown, trash count, boards count, and storage usage.',
    category: 'system',
    requiredPermissions: ['app:stats'],
    readOnly: true,
  },
  {
    name: 'get_app_settings',
    title: 'Get App Capabilities & Settings',
    description: 'Discover supported features, active key permissions, and permitted non-security server settings.',
    category: 'system',
    requiredPermissions: ['app:stats'],
    readOnly: true,
  },
  {
    name: 'update_app_settings',
    title: 'Update Permitted App Settings',
    description: 'Modify permitted non-security settings such as default rate limit or original URL exposure.',
    category: 'system',
    requiredPermissions: ['app:settings'],
    readOnly: false,
  },
];

function formatToolJson(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data, null, 2) }],
  };
}

/**
 * Compact JSON for list results. Indentation can add 20-30% to the tokens a
 * list tool spends, and no model needs it.
 */
function formatToolJsonCompact(data: unknown): CallToolResult {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify(data) }],
  };
}

function formatToolError(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: 'text' as const, text: message }],
  };
}

function notFoundThumbnail(id: string): CallToolResult {
  return formatToolError(
    `Thumbnail "${id}" was not found. Use search_thumbnails with a keyword, or list_thumbnails, to get a valid ID.`
  );
}

function notFoundCollection(id: string): CallToolResult {
  return formatToolError(
    `Collection "${id}" was not found. Call list_collections to get the IDs this connection can use.`
  );
}

const PREVIEW_URL_TTL_SECONDS = 4 * 60 * 60; // 4 hours
const ORIGINAL_URL_TTL_SECONDS = 30 * 60; // 30 minutes

function buildThumbFeedItemUrl(originUrl: string, id: string): string {
  return `${originUrl.replace(/\/+$/, '')}/?item=${encodeURIComponent(id)}`;
}

function resolveAccessibleUrls(item: ThumbnailItem, ctx: McpAuthContext) {
  const canViewOriginal =
    ctx.permissions.has('thumbnails:view_original') && ctx.settings.allowOriginalImageUrls;

  const r2Key = extractR2KeyFromUrl(item.imageUrl);
  const smallR2Key = item.thumbSmallUrl ? extractR2KeyFromUrl(item.thumbSmallUrl) : null;
  const previewSourceKey = smallR2Key || r2Key;

  const previewPath = previewSourceKey
    ? buildSignedMediaPreviewPath(previewSourceKey, {
        ttlSeconds: PREVIEW_URL_TTL_SECONDS,
        width: 640,
        format: 'jpeg',
      })
    : null;

  const previewFallbackPath = previewSourceKey
    ? buildSignedMediaPreviewPath(previewSourceKey, {
        ttlSeconds: PREVIEW_URL_TTL_SECONDS,
        width: 640,
        format: 'webp',
      })
    : null;

  let originalUrl: string | undefined;
  if (canViewOriginal) {
    if (r2Key && item.imageUrl.startsWith('/api/media/')) {
      const signed = buildSignedMediaPath(r2Key, ORIGINAL_URL_TTL_SECONDS, 'original');
      if (signed) originalUrl = `${ctx.originUrl}${signed}`;
    } else if (isSafeExternalHttpUrl(item.imageUrl)) {
      originalUrl = item.imageUrl;
    }
  }

  const externalFallback = isSafeExternalHttpUrl(item.thumbSmallUrl || item.imageUrl)
    ? item.thumbSmallUrl || item.imageUrl
    : undefined;

  return {
    previewUrl: previewPath ? `${ctx.originUrl}${previewPath}` : externalFallback,
    previewFallbackUrl: previewFallbackPath
      ? `${ctx.originUrl}${previewFallbackPath}`
      : isSafeExternalHttpUrl(item.imageUrl)
        ? item.imageUrl
        : undefined,
    ...(originalUrl ? { originalImageUrl: originalUrl } : {}),
  };
}

function sanitizeThumbnailForAgent(
  item: ThumbnailItem,
  ctx: McpAuthContext,
  concise = false
) {
  const urls = resolveAccessibleUrls(item, ctx);
  const base = {
    id: item.id,
    kind: item.kind || 'thumbnail',
    title: item.title,
    creator: item.creator,
    niche: item.niche,
    styles: item.styles || [],
    tags: (item.tags || []).slice(0, concise ? 8 : 30),
    colors: (item.colors || []).slice(0, concise ? 4 : 10),
    width: item.width,
    height: item.height,
    viewsEstimate: item.viewsEstimate,
    thumbFeedUrl: buildThumbFeedItemUrl(ctx.originUrl, item.id),
    isFavorite: Boolean(item.isFavorite),
    ...(urls.previewUrl ? { previewUrl: urls.previewUrl } : {}),
    ...(urls.originalImageUrl ? { originalImageUrl: urls.originalImageUrl } : {}),
  };

  if (concise) return base;

  return {
    ...base,
    ocrText: item.ocrText,
    emotion: item.emotion,
    breakdownNotes: item.breakdownNotes,
    publishedTime: item.publishedTime,
    source: item.source,
    sourceUrl: isSafeExternalHttpUrl(item.sourceUrl || '') ? item.sourceUrl : undefined,
    likesCount: item.likesCount ?? 0,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    ...(urls.previewFallbackUrl ? { previewFallbackUrl: urls.previewFallbackUrl } : {}),
  };
}

export type McpImageFormatOption = 'auto' | 'jpeg' | 'png' | 'webp';

export async function convertImageBufferForMcp(
  sourceBuffer: Buffer,
  sourceMimeType: string,
  options: {
    quality: 'preview' | 'original';
    format?: McpImageFormatOption;
    maxPreviewDimension?: number;
    maxOriginalBytes?: number;
  }
): Promise<{
  buffer: Buffer;
  mimeType: string;
  width: number | null;
  height: number | null;
}> {
  const sharpMod: any = await import('sharp').then((m: any) => m.default || m);
  const requestedFmt = options.format || 'auto';
  const maxDim = options.maxPreviewDimension ?? 640;

  if (options.quality === 'preview') {
    const targetFmt = requestedFmt === 'auto' ? 'jpeg' : requestedFmt;
    const base = sharpMod(sourceBuffer)
      .rotate()
      .resize({ width: maxDim, height: maxDim, fit: 'inside', withoutEnlargement: true });

    let encoded: { data: Buffer; info: { width: number; height: number } };
    let mimeType = 'image/jpeg';
    if (targetFmt === 'webp') {
      encoded = await base.webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/webp';
    } else if (targetFmt === 'png') {
      encoded = await base.png({ compressionLevel: 7 }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/png';
    } else {
      encoded = await base.jpeg({ quality: 82, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/jpeg';
    }
    return {
      buffer: encoded.data,
      mimeType,
      width: encoded.info?.width ?? null,
      height: encoded.info?.height ?? null,
    };
  }

  // Original quality
  const maxOrigBytes = options.maxOriginalBytes ?? 3.5 * 1024 * 1024;
  if (requestedFmt !== 'auto' || sourceBuffer.byteLength > maxOrigBytes) {
    const targetFmt = requestedFmt === 'auto' ? 'jpeg' : requestedFmt;
    let pipeline = sharpMod(sourceBuffer).rotate();
    if (sourceBuffer.byteLength > maxOrigBytes) {
      pipeline = pipeline.resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true });
    }
    let encoded: { data: Buffer; info: { width: number; height: number } };
    let mimeType = 'image/jpeg';
    if (targetFmt === 'webp') {
      encoded = await pipeline.webp({ quality: 88 }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/webp';
    } else if (targetFmt === 'png') {
      encoded = await pipeline.png({ compressionLevel: 6 }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/png';
    } else {
      encoded = await pipeline.jpeg({ quality: 88, mozjpeg: true }).toBuffer({ resolveWithObject: true });
      mimeType = 'image/jpeg';
    }
    return {
      buffer: encoded.data,
      mimeType,
      width: encoded.info?.width ?? null,
      height: encoded.info?.height ?? null,
    };
  }

  let width: number | null = null;
  let height: number | null = null;
  try {
    const meta = await sharpMod(sourceBuffer).metadata();
    width = typeof meta?.width === 'number' ? meta.width : null;
    height = typeof meta?.height === 'number' ? meta.height : null;
  } catch {}
  return {
    buffer: sourceBuffer,
    mimeType: sourceMimeType || 'image/jpeg',
    width,
    height,
  };
}

async function fetchImageBytesForMcp(item: ThumbnailItem, preferSmall: boolean): Promise<{
  buffer: Buffer;
  mimeType: string;
} | null> {
  const candidateUrls: string[] = [];
  if (preferSmall && item.thumbSmallUrl) candidateUrls.push(item.thumbSmallUrl);
  if (item.imageUrl) candidateUrls.push(item.imageUrl);
  if (!preferSmall && item.thumbSmallUrl) candidateUrls.push(item.thumbSmallUrl);

  for (const candidate of candidateUrls) {
    const r2Key = extractR2KeyFromUrl(candidate);
    if (r2Key && isR2Configured()) {
      try {
        const client = getR2Client();
        const { bucketName } = getR2Config();
        const obj = await client.send(
          new GetObjectCommand({ Bucket: bucketName, Key: r2Key })
        );
        if (obj.Body) {
          const bytes = Buffer.from(await obj.Body.transformToByteArray());
          const contentType = (obj.ContentType || 'image/jpeg').toLowerCase();
          if (contentType.startsWith('image/') && !contentType.includes('svg')) {
            return { buffer: bytes, mimeType: contentType };
          }
        }
      } catch {}
    }

    if (isSafeExternalHttpUrl(candidate)) {
      try {
        const res = await safeExternalFetch(candidate, {
          timeoutMs: 12000,
          headers: { 'User-Agent': 'ThumbFeed-MCP/1.0' },
        });
        if (res.ok) {
          const ct = (res.headers.get('content-type') || 'image/jpeg').toLowerCase();
          if (ct.startsWith('image/') && !ct.includes('svg')) {
            const bytes = await readResponseBufferWithLimit(res, 10 * 1024 * 1024);
            return { buffer: bytes, mimeType: ct.split(';')[0] };
          }
        }
      } catch {}
    }
  }

  return null;
}

async function runWithAudit(
  ctx: McpAuthContext,
  toolName: string,
  requiredPermissions: McpPermission[],
  fn: () => Promise<{
    result: CallToolResult;
    affectedIds?: string[];
    summary?: string;
  }>
): Promise<CallToolResult> {
  const start = Date.now();
  const missing = requiredPermissions.filter((perm) => !ctx.permissions.has(perm));
  if (missing.length > 0) {
    const errMsg = `Permission denied. This API key lacks required permission(s): ${missing.join(', ')}`;
    await recordMcpAuditLog({
      keyId: ctx.keyId,
      keyName: ctx.keyName,
      ownerUid: ctx.ownerUid,
      action: 'tool_call',
      toolName,
      status: 'denied',
      durationMs: Date.now() - start,
      error: errMsg,
    });
    return formatToolError(errMsg);
  }

  try {
    const out = await fn();
    await recordMcpAuditLog({
      keyId: ctx.keyId,
      keyName: ctx.keyName,
      ownerUid: ctx.ownerUid,
      action: 'tool_call',
      toolName,
      status: 'success',
      durationMs: Date.now() - start,
      affectedIds: out.affectedIds,
      summary: out.summary,
    });
    return out.result;
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected tool execution error';
    await recordMcpAuditLog({
      keyId: ctx.keyId,
      keyName: ctx.keyName,
      ownerUid: ctx.ownerUid,
      action: 'tool_call',
      toolName,
      status: 'error',
      durationMs: Date.now() - start,
      error: message,
    });
    return formatToolError(message);
  }
}

const PUBLIC_OMITTED_TOOLS = new Set([
  'list_trash',
  'find_duplicate_thumbnails',
  'list_collections',
  'get_collection',
  'upload_thumbnail',
  'update_thumbnail',
  'toggle_favorite',
  'bulk_update_thumbnails',
  'trash_thumbnails',
  'restore_thumbnails',
  'create_collection',
  'update_collection',
  'delete_collection',
  'organize_collection_thumbnails',
  'update_app_settings',
]);

export function createThumbFeedMcpServer(ctx: McpAuthContext): McpServer {
  const isPublic = Boolean(ctx.isPublicAnonymous);
  const server = new McpServer(
    {
      name: 'thumbfeed-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions:
        'ThumbFeed is a searchable library of YouTube thumbnail references. Most tasks start with search_thumbnails (when the user gives a keyword, topic, or creator) or list_thumbnails (when they only want to browse or filter). Both return compact items, total, and hasMore; send the nextPage value back to get more. To show results to the user, call show_thumbnail_gallery with 1-24 IDs (or show_thumbnail for one). Call get_thumbnail only when you need one item\'s full metadata, and get_thumbnail_image only when you must inspect the pixels yourself. Write tools need an API key or sign-in with the right permission; if a call fails with a permission error, tell the user which action is missing instead of retrying. Never invent IDs: if an ID is not found, search again.',
    }
  );

  // 1. list_thumbnails
  server.registerTool(
    'list_thumbnails',
    {
      title: 'List Thumbnails',
      description:
        'Browse the library page by page with filters only (niche, style, colour family, creator, favorites, kind, sort). Use this when you have no keyword. If you have a keyword or a person to look for, use search_thumbnails instead. Returns compact items plus total and hasMore. Pass IDs to show_thumbnail_gallery to show them in chat.',
      inputSchema: {
        page: z.number().int().min(0).max(500).optional(),
        pageSize: z.number().int().min(1).max(50).optional(),
        niche: z.string().trim().max(60).optional().describe('Category name, for example "Gaming". Omit for all.'),
        style: z.string().trim().max(80).optional().describe('One visual style, for example "Face Close-up".'),
        colorFamily: z.string().trim().max(40).optional().describe('Colour family, for example "red" or "cyan".'),
        creator: z.string().trim().max(100).optional(),
        kind: z.enum(['thumbnail', 'poster']).optional(),
        favoritesOnly: z.boolean().optional(),
        sort: z.enum(['latest', 'popular', 'random']).optional(),
        responseFormat: z
          .enum(['concise', 'detailed'])
          .optional()
          .describe('concise (default) returns core fields only. detailed adds notes and OCR text.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'list_thumbnails', ['thumbnails:read'], async () => {
        const page = args.page ?? 0;
        const pageSize = args.pageSize ?? 20;
        const detailed = args.responseFormat === 'detailed';
        const res = await queryGalleryPage({
          search: '',
          niche: args.niche || 'All',
          styles: args.style ? [args.style] : [],
          colors: args.colorFamily ? [args.colorFamily as ColorFamily] : [],
          sort: args.sort || 'latest',
          seed: 42,
          page,
          pageSize,
          creator: args.creator,
          favoritesOnly: args.favoritesOnly,
          kind: args.kind,
        });
        const hasMore = page * res.pageSize + res.items.length < res.total;
        return {
          summary: `Listed ${res.items.length} of ${res.total} items (page ${page})`,
          result: formatToolJsonCompact({
            total: res.total,
            page: res.page,
            pageSize: res.pageSize,
            hasMore,
            nextPage: hasMore ? page + 1 : null,
            items: res.items.map((it) => sanitizeThumbnailForAgent(it, ctx, !detailed)),
          }),
        };
      })
  );

  // 2. search_thumbnails
  server.registerTool(
    'search_thumbnails',
    {
      title: 'Search Thumbnails',
      description:
        'Find thumbnails by keyword across title, tags, category, creator, and OCR text. Use this whenever the user names a topic, person, or words from a thumbnail. For plain browsing with no keyword, use list_thumbnails. Results include total and hasMore, so you can page. Pass IDs to show_thumbnail_gallery.',
      inputSchema: {
        query: z.string().trim().max(120).optional().describe('Words to match, for example "gaming face close-up".'),
        niche: z.string().trim().max(60).optional(),
        tag: z.string().trim().max(60).optional(),
        creator: z.string().trim().max(100).optional(),
        collectionId: z.string().trim().max(128).optional(),
        style: z.string().trim().max(80).optional(),
        colorFamily: z.string().trim().max(40).optional(),
        favoritesOnly: z.boolean().optional(),
        sort: z.enum(['latest', 'popular', 'random']).optional(),
        limit: z.number().int().min(1).max(50).optional().describe('Items per page. Default 20.'),
        page: z.number().int().min(0).max(100).optional().describe('Zero-based page. Use nextPage from the result.'),
        responseFormat: z.enum(['concise', 'detailed']).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'search_thumbnails', ['thumbnails:read'], async () => {
        const limit = args.limit ?? 20;
        const page = args.page ?? 0;
        const detailed = args.responseFormat === 'detailed';
        const effectiveNiche = args.niche || args.tag || 'All';

        if (args.collectionId) {
          if (isPublic) {
            return {
              summary: 'Denied collection search for unauthenticated client',
              result: formatToolError(
                'Searching inside personal collections requires an API key or OAuth sign-in.'
              ),
            };
          }
          const boards = await getUserBoards(ctx.ownerUid, ctx.ownerEmail);
          const board = boards.find((b) => b.id === args.collectionId);
          if (!board) {
            return {
              summary: `Collection ${args.collectionId} not found`,
              result: formatToolError(`Collection "${args.collectionId}" was not found.`),
            };
          }
          const boardItems = await getGalleryItemsByIds(board.thumbnailIds);
          const needle = (args.query || '').toLowerCase();
          const creatorNeedle = (args.creator || '').toLowerCase();
          let matched = boardItems;
          if (effectiveNiche !== 'All') {
            const nl = effectiveNiche.toLowerCase();
            matched = matched.filter(
              (it) =>
                (it.niche || '').toLowerCase() === nl ||
                (it.tags || []).some((t) => t.toLowerCase() === nl)
            );
          }
          if (creatorNeedle) {
            matched = matched.filter((it) => (it.creator || '').toLowerCase().includes(creatorNeedle));
          }
          if (args.favoritesOnly) matched = matched.filter((it) => Boolean(it.isFavorite));
          if (args.style) {
            const styleNeedle = args.style.toLowerCase();
            matched = matched.filter((it) =>
              (it.styles || []).some((s) => s.toLowerCase() === styleNeedle)
            );
          }
          if (args.colorFamily) {
            const colorNeedle = args.colorFamily.toLowerCase();
            matched = matched.filter((it) =>
              (it.colors || []).some((c) => c.toLowerCase().includes(colorNeedle))
            );
          }
          if (needle) {
            matched = matched.filter((it) => doesThumbnailMatchSearch(it, needle));
          }
          const offset = page * limit;
          const sliced = matched.slice(offset, offset + limit);
          const hasMore = offset + sliced.length < matched.length;
          return {
            summary: `Found ${matched.length} items in collection ${board.name}`,
            result: formatToolJsonCompact({
              total: matched.length,
              returned: sliced.length,
              page,
              hasMore,
              nextPage: hasMore ? page + 1 : null,
              collection: { id: board.id, name: board.name },
              items: sliced.map((it) => sanitizeThumbnailForAgent(it, ctx, !detailed)),
            }),
          };
        }

        const res = await queryGalleryPage({
          search: args.query || '',
          niche: effectiveNiche,
          styles: args.style ? [args.style] : [],
          colors: args.colorFamily ? [args.colorFamily as ColorFamily] : [],
          sort: args.sort || 'latest',
          seed: 42,
          page,
          pageSize: limit,
          creator: args.creator,
          favoritesOnly: args.favoritesOnly,
        });
        const hasMore = page * res.pageSize + res.items.length < res.total;

        return {
          summary: `Search "${args.query || ''}" matched ${res.total} items`,
          result: formatToolJsonCompact({
            total: res.total,
            returned: res.items.length,
            page,
            hasMore,
            nextPage: hasMore ? page + 1 : null,
            items: res.items.map((it) => sanitizeThumbnailForAgent(it, ctx, !detailed)),
          }),
        };
      })
  );

  // 3. get_thumbnail
  server.registerTool(
    'get_thumbnail',
    {
      title: 'Get Thumbnail Metadata',
      description:
        'Get one thumbnail by ID, with full metadata, tags, colours, notes, and a short-lived originalImageUrl when the key allows it. Use this when you already have an ID. For the image pixels use get_thumbnail_image. For a visual card in chat use show_thumbnail.',
      inputSchema: {
        id: z.string().trim().min(1).max(160),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'get_thumbnail', ['thumbnails:read'], async () => {
        const item = await getGalleryItemById(args.id);
        if (!item) {
          return {
            affectedIds: [args.id],
            summary: `Thumbnail ${args.id} not found`,
            result: notFoundThumbnail(args.id),
          };
        }
        return {
          affectedIds: [item.id],
          summary: `Fetched metadata for ${item.id}`,
          result: formatToolJson({
            thumbnail: sanitizeThumbnailForAgent(item, ctx),
          }),
        };
      })
  );

  // 4. get_thumbnail_image
  server.registerTool(
    'get_thumbnail_image',
    {
      title: 'Get Thumbnail Image for Visual Analysis',
      description:
        'Return the image bytes so you can inspect composition, text, and colours yourself. Defaults to a light 640px JPEG preview. quality="original" needs thumbnails:view_original and is capped at 2MB. Do not use this to show an image to the user; use show_thumbnail_gallery or show_thumbnail for that, which cost fewer tokens.',
      inputSchema: {
        id: z.string().trim().min(1).max(160),
        quality: z.enum(['preview', 'original']).optional(),
        format: z.enum(['auto', 'jpeg', 'png', 'webp']).optional(),
        includeTrash: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const quality = args.quality || 'preview';
      const format = args.format || 'auto';
      const required: McpPermission[] =
        quality === 'original'
          ? ['thumbnails:read', 'thumbnails:view_original']
          : ['thumbnails:read'];

      return runWithAudit(ctx, 'get_thumbnail_image', required, async () => {
        if (isPublic && args.includeTrash) {
          return {
            affectedIds: [args.id],
            result: formatToolError('Trash access requires an authenticated API key or OAuth sign-in.'),
          };
        }
        let item = await getGalleryItemById(args.id);
        if (!item && args.includeTrash && !isPublic) {
          const trashed = await getTrashedThumbnails();
          item = trashed.find((t) => t.id === args.id) || null;
        }
        if (!item) {
          return {
            affectedIds: [args.id],
            result: notFoundThumbnail(args.id),
          };
        }

        const fetched = await fetchImageBytesForMcp(item, quality === 'preview');
        if (!fetched) {
          return {
            affectedIds: [item.id],
            result: formatToolError(`Unable to fetch image bytes for "${item.id}".`),
          };
        }

        const converted = await convertImageBufferForMcp(fetched.buffer, fetched.mimeType, {
          quality,
          format,
          maxPreviewDimension: 640,
          maxOriginalBytes: 2 * 1024 * 1024,
        });

        const deliveredWidth = converted.width ?? item.width;
        const deliveredHeight = converted.height ?? item.height;

        return {
          affectedIds: [item.id],
          summary: `Returned ${quality} ${converted.mimeType} image (${Math.round(converted.buffer.byteLength / 1024)} KB) for ${item.id}`,
          result: {
            content: [
              {
                type: 'image' as const,
                data: converted.buffer.toString('base64'),
                mimeType: converted.mimeType,
              },
              {
                type: 'text' as const,
                text: JSON.stringify(
                  {
                    id: item.id,
                    title: item.title,
                    creator: item.creator,
                    quality,
                    mimeType: converted.mimeType,
                    bytes: converted.buffer.byteLength,
                    width: deliveredWidth,
                    height: deliveredHeight,
                    originalWidth: item.width,
                    originalHeight: item.height,
                  },
                  null,
                  2
                ),
              },
            ],
          },
        };
      });
    }
  );

  // 4b. get_thumbnail_images (Batch image retrieval for multimodal comparison)
  server.registerTool(
    'get_thumbnail_images',
    {
      title: 'Batch Get Thumbnail Images',
      description:
        'Retrieve up to 8 thumbnail image content blocks and metadata in one call for side-by-side visual inspection by multimodal AI agents.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(8),
        quality: z.enum(['preview', 'original']).optional(),
        format: z.enum(['auto', 'jpeg', 'png', 'webp']).optional(),
        includeTrash: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) => {
      const quality = args.quality || 'preview';
      const format = args.format || 'auto';
      const required: McpPermission[] =
        quality === 'original'
          ? ['thumbnails:read', 'thumbnails:view_original']
          : ['thumbnails:read'];

      return runWithAudit(ctx, 'get_thumbnail_images', required, async () => {
        if (isPublic && args.includeTrash) {
          return {
            affectedIds: args.ids,
            result: formatToolError('Trash access requires an authenticated API key or OAuth sign-in.'),
          };
        }
        const uniqueIds = Array.from(new Set(args.ids)).slice(0, 8);
        const fetchedMap = new Map(
          (await getGalleryItemsByIds(uniqueIds)).map((it) => [it.id, it])
        );
        const trashedCache = args.includeTrash && !isPublic ? await getTrashedThumbnails() : [];

        const resolved = await Promise.all(
          uniqueIds.map(async (id) => {
            let item = fetchedMap.get(id) || null;
            if (!item && args.includeTrash && !isPublic) {
              item = trashedCache.find((t) => t.id === id) || null;
            }
            if (!item) return { id, found: false as const };
            const fetched = await fetchImageBytesForMcp(item, quality === 'preview');
            if (!fetched) return { id, found: false as const };
            const converted = await convertImageBufferForMcp(fetched.buffer, fetched.mimeType, {
              quality,
              format,
              maxPreviewDimension: 480,
              maxOriginalBytes: 1024 * 1024,
            });
            return { id, found: true as const, item, converted };
          })
        );

        const content: CallToolResult['content'] = [];
        const itemsMeta: Array<{
          id: string;
          title: string;
          creator?: string;
          mimeType: string;
          bytes: number;
          width: number | null | undefined;
          height: number | null | undefined;
        }> = [];
        const notFoundIds: string[] = [];

        for (const entry of resolved) {
          if (!entry.found) {
            notFoundIds.push(entry.id);
            continue;
          }
          content.push({
            type: 'image' as const,
            data: entry.converted.buffer.toString('base64'),
            mimeType: entry.converted.mimeType,
          });
          itemsMeta.push({
            id: entry.item.id,
            title: entry.item.title,
            creator: entry.item.creator,
            mimeType: entry.converted.mimeType,
            bytes: entry.converted.buffer.byteLength,
            width: entry.converted.width ?? entry.item.width,
            height: entry.converted.height ?? entry.item.height,
          });
        }

        if (itemsMeta.length === 0) {
          return {
            affectedIds: uniqueIds,
            result: formatToolError('None of the requested thumbnail images could be retrieved.'),
          };
        }

        const summaryObj = {
          count: itemsMeta.length,
          quality,
          notFoundIds,
          items: itemsMeta,
        };
        content.push({
          type: 'text' as const,
          text: JSON.stringify(summaryObj, null, 2),
        });

        return {
          affectedIds: itemsMeta.map((m) => m.id),
          summary: `Returned batch of ${itemsMeta.length} ${quality} image(s)`,
          result: {
            content,
            structuredContent: summaryObj,
          },
        };
      });
    }
  );

  if (!isPublic) {
  // 5. upload_thumbnail
  server.registerTool(
    'upload_thumbnail',
    {
      title: 'Upload Thumbnail',
      description:
        'Upload and ingest a new thumbnail or poster into ThumbFeed from a safe HTTPS imageUrl, a YouTube videoId/videoUrl, or a base64 image data URI (<= 10MB). Automatically optimizes, extracts colors, saves to R2/storage, and optionally adds it to a collection.',
      inputSchema: {
        imageUrl: z.string().trim().max(15 * 1024 * 1024).optional(),
        youtubeVideoUrlOrId: z.string().trim().max(300).optional(),
        title: z.string().trim().min(1).max(180).optional(),
        creator: z.string().trim().max(100).optional(),
        niche: z.string().trim().max(60).optional(),
        tags: z.array(z.string().trim().max(60)).max(25).optional(),
        styles: z.array(z.string().trim().max(80)).max(15).optional(),
        kind: z.enum(['thumbnail', 'poster']).optional(),
        viewsEstimate: z.string().trim().max(40).optional(),
        sourceUrl: z.string().trim().max(2048).optional(),
        ocrText: z.string().trim().max(2000).optional(),
        searchKeywords: z.string().trim().max(2000).optional(),
        isFavorite: z.boolean().optional(),
        collectionId: z.string().trim().max(128).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
    },
    async (args) => {
      const required: McpPermission[] = args.collectionId
        ? ['thumbnails:upload', 'collections:manage']
        : ['thumbnails:upload'];

      return runWithAudit(ctx, 'upload_thumbnail', required, async () => {
        let resolvedImageUrl = args.imageUrl || '';
        let resolvedTitle = args.title;
        let resolvedCreator = args.creator;
        let resolvedViews = args.viewsEstimate;
        let resolvedPublishedTime: string | undefined;
        let resolvedSourceUrl = args.sourceUrl;
        let videoId: string | undefined;

        if (args.youtubeVideoUrlOrId) {
          const vid = extractYouTubeVideoId(args.youtubeVideoUrlOrId);
          if (!vid) {
            return {
              result: formatToolError('Invalid YouTube video ID or URL.'),
            };
          }
          videoId = vid;
          if (!resolvedImageUrl) {
            resolvedImageUrl = `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`;
          }
          if (!resolvedSourceUrl) {
            resolvedSourceUrl = `https://www.youtube.com/watch?v=${vid}`;
          }
          if (!resolvedTitle || !resolvedCreator || !resolvedViews || !resolvedPublishedTime) {
            try {
              const ytDetails = await fetchYouTubeVideoDetailsBatch([vid]);
              const info = ytDetails[vid];
              if (info) {
                resolvedTitle = resolvedTitle || info.title;
                resolvedCreator = resolvedCreator || info.creator;
                resolvedViews = resolvedViews || info.views;
                resolvedPublishedTime = resolvedPublishedTime || info.publishedTime;
              }
            } catch {}
          }
        }

        if (!resolvedImageUrl) {
          return {
            result: formatToolError('Either imageUrl or youtubeVideoUrlOrId is required.'),
          };
        }

        const parsed = uploadItemSchema.safeParse({
          kind: args.kind,
          videoId,
          imageUrl: resolvedImageUrl,
          sourceUrl: resolvedSourceUrl,
          title: resolvedTitle || 'Thumbnail',
          creator: resolvedCreator,
          niche: args.niche,
          tags: args.tags,
          styles: args.styles,
          viewsEstimate: resolvedViews,
          publishedTime: resolvedPublishedTime,
          ocrText: args.ocrText,
          searchKeywords: args.searchKeywords,
          isFavorite: args.isFavorite,
        });

        if (!parsed.success) {
          return {
            result: formatToolError(`Invalid upload payload: ${parsed.error.issues[0]?.message || 'validation error'}`),
          };
        }

        const uploadRes = await processAndUploadThumbnails([parsed.data], {
          maxImageBytes: MAX_MCP_UPLOAD_IMAGE_BYTES,
        });

        if (!uploadRes.success || uploadRes.savedItems.length === 0) {
          return {
            result: formatToolError(
              uploadRes.warnings?.join('; ') || 'Failed to ingest thumbnail image.'
            ),
          };
        }

        const saved = uploadRes.savedItems[0];
        let addedToCollection: string | undefined;
        if (args.collectionId) {
          const organized = await organizeBoardThumbnails(ctx.ownerUid, ctx.ownerEmail, {
            boardId: args.collectionId,
            action: 'add',
            thumbnailIds: [saved.id],
          });
          if (organized) addedToCollection = organized.board.name;
        }

        return {
          affectedIds: [saved.id],
          summary: `Uploaded "${saved.title}" (${saved.id})`,
          result: formatToolJson({
            success: true,
            storageProvider: uploadRes.storageProvider,
            thumbnail: sanitizeThumbnailForAgent(saved, ctx),
            ...(addedToCollection ? { addedToCollection } : {}),
            ...(uploadRes.warnings ? { warnings: uploadRes.warnings } : {}),
          }),
        };
      });
    }
  );

  // 6. update_thumbnail
  server.registerTool(
    'update_thumbnail',
    {
      title: 'Edit Thumbnail Metadata',
      description:
        'Change metadata on one existing thumbnail. Pass only the fields you want to change. Get the ID from search_thumbnails or list_thumbnails first. This does not change the image; use upload_thumbnail for a new item.',
      inputSchema: {
        id: z.string().trim().min(1).max(160),
        title: z.string().trim().min(1).max(180).optional(),
        creator: z.string().trim().max(100).optional(),
        niche: z.string().trim().max(60).optional(),
        tags: z.array(z.string().trim().max(60)).max(30).optional(),
        styles: z.array(z.string().trim().max(80)).max(15).optional(),
        viewsEstimate: z.string().trim().max(40).optional(),
        ocrText: z.string().trim().max(2000).optional(),
        searchKeywords: z.string().trim().max(2000).optional(),
        breakdownNotes: z.string().trim().max(4000).optional(),
        emotion: z.enum(['Shocked', 'Intense', 'Curious', 'Happy', 'Mysterious', 'Urgent', 'Confident']).nullable().optional(),
        isFavorite: z.boolean().optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'update_thumbnail', ['thumbnails:edit'], async () => {
        const updated = await updateGalleryItemMetadata(
          { id: args.id },
          {
            title: args.title,
            creator: args.creator,
            niche: args.niche,
            tags: args.tags,
            styles: args.styles as VisualStyle[] | undefined,
            viewsEstimate: args.viewsEstimate,
            ocrText: args.ocrText,
            searchKeywords: args.searchKeywords,
            breakdownNotes: args.breakdownNotes,
            emotion: args.emotion,
            isFavorite: args.isFavorite,
          }
        );

        if (!updated) {
          return {
            affectedIds: [args.id],
            result: formatToolError(
              `Thumbnail "${args.id}" was not updated. Either the ID does not exist or no field changed. Call search_thumbnails to confirm the ID, then pass at least one field.`
            ),
          };
        }

        return {
          affectedIds: [updated.id],
          summary: `Updated metadata for ${updated.id}`,
          result: formatToolJson({
            success: true,
            thumbnail: sanitizeThumbnailForAgent(updated, ctx),
          }),
        };
      })
  );

  // 7. toggle_favorite
  server.registerTool(
    'toggle_favorite',
    {
      title: 'Manage Favorites',
      description: 'Mark or unmark one or more thumbnails as favorites.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(50),
        isFavorite: z.boolean(),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const required: McpPermission[] =
        args.ids.length > 1 ? ['thumbnails:edit', 'bulk:execute'] : ['thumbnails:edit'];
      return runWithAudit(ctx, 'toggle_favorite', required, async () => {
        const res = await bulkUpdateGalleryItems(args.ids, { isFavorite: args.isFavorite });
        return {
          affectedIds: res.updatedItems.map((i) => i.id),
          summary: `${args.isFavorite ? 'Favorited' : 'Unfavorited'} ${res.updatedItems.length} item(s)`,
          result: formatToolJson({
            success: res.updatedItems.length > 0,
            updatedCount: res.updatedItems.length,
            notFoundIds: res.notFoundIds,
            items: res.updatedItems.map((i) => ({ id: i.id, title: i.title, isFavorite: Boolean(i.isFavorite) })),
          }),
        };
      });
    }
  );

  // 8. bulk_update_thumbnails
  server.registerTool(
    'bulk_update_thumbnails',
    {
      title: 'Bulk Update Thumbnails',
      description:
        'Organize up to 50 thumbnails in one call: set niche, creator, addTags, removeTags, styles, isFavorite, and/or add/remove from a collection.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(50),
        niche: z.string().trim().max(60).optional(),
        creator: z.string().trim().max(100).optional(),
        addTags: z.array(z.string().trim().max(60)).max(20).optional(),
        removeTags: z.array(z.string().trim().max(60)).max(20).optional(),
        styles: z.array(z.string().trim().max(80)).max(15).optional(),
        isFavorite: z.boolean().optional(),
        addToCollectionId: z.string().trim().max(128).optional(),
        removeFromCollectionId: z.string().trim().max(128).optional(),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      const hasMetadataChange =
        args.niche !== undefined ||
        args.creator !== undefined ||
        (args.addTags?.length ?? 0) > 0 ||
        (args.removeTags?.length ?? 0) > 0 ||
        args.styles !== undefined ||
        args.isFavorite !== undefined;
      const hasBoardChange = Boolean(args.addToCollectionId || args.removeFromCollectionId);

      const required: McpPermission[] = ['bulk:execute'];
      if (hasMetadataChange) required.push('thumbnails:edit');
      if (hasBoardChange) required.push('collections:manage');

      return runWithAudit(ctx, 'bulk_update_thumbnails', required, async () => {
        let updatedCount = 0;
        let notFoundIds: string[] = [];

        if (hasMetadataChange) {
          const res = await bulkUpdateGalleryItems(args.ids, {
            niche: args.niche,
            creator: args.creator,
            addTags: args.addTags,
            removeTags: args.removeTags,
            styles: args.styles as VisualStyle[] | undefined,
            isFavorite: args.isFavorite,
          });
          updatedCount = res.updatedItems.length;
          notFoundIds = res.notFoundIds;
        }

        const boardChanges: Array<{ boardId: string; name: string; count: number }> = [];
        if (args.addToCollectionId) {
          const added = await organizeBoardThumbnails(ctx.ownerUid, ctx.ownerEmail, {
            boardId: args.addToCollectionId,
            action: 'add',
            thumbnailIds: args.ids,
          });
          if (added) {
            boardChanges.push({
              boardId: added.board.id,
              name: added.board.name,
              count: added.board.thumbnailIds.length,
            });
          }
        }
        if (args.removeFromCollectionId) {
          const removed = await organizeBoardThumbnails(ctx.ownerUid, ctx.ownerEmail, {
            boardId: args.removeFromCollectionId,
            action: 'remove',
            thumbnailIds: args.ids,
          });
          if (removed) {
            boardChanges.push({
              boardId: removed.board.id,
              name: removed.board.name,
              count: removed.board.thumbnailIds.length,
            });
          }
        }

        return {
          affectedIds: args.ids,
          summary: `Bulk updated ${updatedCount} item(s) across ${args.ids.length} IDs`,
          result: formatToolJson({
            success: updatedCount > 0 || boardChanges.length > 0,
            updatedCount,
            notFoundIds,
            boardChanges,
          }),
        };
      });
    }
  );

  // 9. trash_thumbnails
  server.registerTool(
    'trash_thumbnails',
    {
      title: 'Move Thumbnails to Trash',
      description:
        'Soft-delete up to 50 thumbnails to Trash. Stored media files remain intact so items can be restored later via restore_thumbnails. Permanent deletion is not allowed for AI agents.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(50),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async (args) => {
      const required: McpPermission[] =
        args.ids.length > 1 ? ['thumbnails:trash', 'bulk:execute'] : ['thumbnails:trash'];
      return runWithAudit(ctx, 'trash_thumbnails', required, async () => {
        const res = await moveThumbnailsToTrash(args.ids, `${ctx.keyName} (${ctx.ownerEmail})`);
        return {
          affectedIds: res.trashedItems.map((i) => i.id),
          summary: `Moved ${res.trashedItems.length} item(s) to Trash`,
          result: formatToolJson({
            success: res.trashedItems.length > 0,
            trashedCount: res.trashedItems.length,
            notFoundIds: res.notFoundIds,
            trashedItems: res.trashedItems.map((i) => ({
              id: i.id,
              title: i.title,
              trashedAt: i.trashedAt,
            })),
          }),
        };
      });
    }
  );

  // 10. list_trash
  server.registerTool(
    'list_trash',
    {
      title: 'List Trashed Thumbnails',
      description: 'List thumbnails currently stored in Trash along with when and by whom they were trashed.',
      inputSchema: {
        limit: z.number().int().min(1).max(100).optional(),
        offset: z.number().int().min(0).max(10000).optional().describe('Items to skip. Default 0.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'list_trash', ['thumbnails:read'], async () => {
        const items = await getTrashedThumbnails();
        const limit = args.limit ?? 50;
        const offset = args.offset ?? 0;
        const sliced = items.slice(offset, offset + limit);
        const hasMore = offset + sliced.length < items.length;
        return {
          summary: `Listed ${sliced.length} of ${items.length} trashed items`,
          result: formatToolJsonCompact({
            total: items.length,
            returned: sliced.length,
            offset,
            hasMore,
            nextOffset: hasMore ? offset + sliced.length : null,
            items: sliced.map((i) => ({
              id: i.id,
              title: i.title,
              creator: i.creator,
              niche: i.niche,
              trashedAt: i.trashedAt,
              trashedBy: i.trashedBy,
            })),
          }),
        };
      })
  );

  // 11. restore_thumbnails
  server.registerTool(
    'restore_thumbnails',
    {
      title: 'Restore Thumbnails from Trash',
      description: 'Restore soft-deleted thumbnails from Trash back into the active ThumbFeed gallery.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(50),
      },
      annotations: { destructiveHint: false, idempotentHint: true },
    },
    async (args) => {
      const required: McpPermission[] =
        args.ids.length > 1 ? ['thumbnails:restore', 'bulk:execute'] : ['thumbnails:restore'];
      return runWithAudit(ctx, 'restore_thumbnails', required, async () => {
        const res = await restoreThumbnailsFromTrash(args.ids);
        return {
          affectedIds: res.restoredItems.map((i) => i.id),
          summary: `Restored ${res.restoredItems.length} item(s) from Trash`,
          result: formatToolJson({
            success: res.restoredItems.length > 0,
            restoredCount: res.restoredItems.length,
            notFoundIds: res.notFoundIds,
            restoredItems: res.restoredItems.map((i) => sanitizeThumbnailForAgent(i, ctx)),
          }),
        };
      });
    }
  );

  // 12. find_duplicate_thumbnails
  server.registerTool(
    'find_duplicate_thumbnails',
    {
      title: 'Find Duplicate Thumbnails',
      description:
        'Detect potential duplicate thumbnails in the gallery using image hashes, URLs, fingerprints, and identical title+creator pairs.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runWithAudit(ctx, 'find_duplicate_thumbnails', ['thumbnails:read'], async () => {
        const dupes = await findDuplicateThumbnails();
        return {
          summary: `Scanned ${dupes.totalChecked} items, found ${dupes.duplicateGroups.length} duplicate group(s)`,
          result: formatToolJson(dupes),
        };
      })
  );

  // 13. list_collections
  server.registerTool(
    'list_collections',
    {
      title: 'List Collections (Boards)',
      description: 'View all personal collections/boards belonging to the API key owner.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runWithAudit(ctx, 'list_collections', ['thumbnails:read'], async () => {
        const boards = await getUserBoards(ctx.ownerUid, ctx.ownerEmail);
        return {
          summary: `Listed ${boards.length} collections`,
          result: formatToolJson({
            count: boards.length,
            collections: boards.map((b) => ({
              id: b.id,
              name: b.name,
              description: b.description,
              colorTheme: b.colorTheme,
              itemCount: b.thumbnailIds.length,
              createdAt: b.createdAt,
            })),
          }),
        };
      })
  );

  // 14. get_collection
  server.registerTool(
    'get_collection',
    {
      title: 'Get Collection Contents',
      description:
        'View a collection/board and its thumbnail items. Pass returned IDs to show_thumbnail_gallery to render the board visually in chat.',
      inputSchema: {
        collectionId: z.string().trim().min(1).max(128),
        limit: z.number().int().min(1).max(100).optional().describe('Items per page. Default 50.'),
        page: z.number().int().min(0).max(100).optional().describe('Zero-based page. Use nextPage from the result.'),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'get_collection', ['thumbnails:read'], async () => {
        const boards = await getUserBoards(ctx.ownerUid, ctx.ownerEmail);
        const board = boards.find((b) => b.id === args.collectionId);
        if (!board) {
          return {
            affectedIds: [args.collectionId],
            result: notFoundCollection(args.collectionId),
          };
        }
        const limit = args.limit ?? 50;
        const page = args.page ?? 0;
        const offset = page * limit;
        const pageIds = board.thumbnailIds.slice(offset, offset + limit);
        const resolved = await getGalleryItemsByIds(pageIds);
        const hasMore = offset + pageIds.length < board.thumbnailIds.length;

        return {
          affectedIds: [board.id],
          summary: `Loaded collection "${board.name}" (${resolved.length} items, page ${page})`,
          result: formatToolJsonCompact({
            collection: {
              id: board.id,
              name: board.name,
              description: board.description,
              colorTheme: board.colorTheme,
              totalItems: board.thumbnailIds.length,
              createdAt: board.createdAt,
            },
            page,
            hasMore,
            nextPage: hasMore ? page + 1 : null,
            items: resolved.map((it) => sanitizeThumbnailForAgent(it, ctx, true)),
          }),
        };
      })
  );

  // 15. create_collection
  server.registerTool(
    'create_collection',
    {
      title: 'Create Collection',
      description: 'Create a new personal collection/board.',
      inputSchema: {
        name: z.string().trim().min(1).max(120),
        description: z.string().trim().max(500).optional(),
        colorTheme: z.string().trim().max(32).optional(),
        thumbnailIds: z.array(z.string().trim().min(1).max(160)).max(200).optional(),
      },
    },
    async (args) =>
      runWithAudit(ctx, 'create_collection', ['collections:manage'], async () => {
        const created = await createUserBoard(ctx.ownerUid, ctx.ownerEmail, args);
        return {
          affectedIds: [created.id],
          summary: `Created collection "${created.name}" (${created.id})`,
          result: formatToolJson({ success: true, collection: created }),
        };
      })
  );

  // 16. update_collection
  server.registerTool(
    'update_collection',
    {
      title: 'Update / Rename Collection',
      description: 'Rename an existing collection or update its description and colorTheme.',
      inputSchema: {
        collectionId: z.string().trim().min(1).max(128),
        name: z.string().trim().min(1).max(120).optional(),
        description: z.string().trim().max(500).nullable().optional(),
        colorTheme: z.string().trim().max(32).nullable().optional(),
      },
    },
    async (args) =>
      runWithAudit(ctx, 'update_collection', ['collections:manage'], async () => {
        const updated = await updateUserBoard(ctx.ownerUid, ctx.ownerEmail, args.collectionId, {
          name: args.name,
          description: args.description,
          colorTheme: args.colorTheme,
        });
        if (!updated) {
          return {
            affectedIds: [args.collectionId],
            result: formatToolError(`Collection "${args.collectionId}" was not found.`),
          };
        }
        return {
          affectedIds: [updated.id],
          summary: `Updated collection "${updated.name}"`,
          result: formatToolJson({ success: true, collection: updated }),
        };
      })
  );

  // 17. delete_collection
  server.registerTool(
    'delete_collection',
    {
      title: 'Delete Collection',
      description: 'Delete a personal collection board without deleting any thumbnails from the gallery.',
      inputSchema: {
        collectionId: z.string().trim().min(1).max(128),
      },
      annotations: { destructiveHint: true, idempotentHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'delete_collection', ['collections:manage'], async () => {
        const deleted = await deleteUserBoard(ctx.ownerUid, ctx.ownerEmail, args.collectionId);
        if (!deleted) {
          return {
            affectedIds: [args.collectionId],
            result: formatToolError(`Collection "${args.collectionId}" was not found.`),
          };
        }
        return {
          affectedIds: [args.collectionId],
          summary: `Deleted collection ${args.collectionId}`,
          result: formatToolJson({ success: true, deletedCollectionId: args.collectionId }),
        };
      })
  );

  // 18. organize_collection_thumbnails
  server.registerTool(
    'organize_collection_thumbnails',
    {
      title: 'Organize Collection Thumbnails',
      description:
        'Add, remove, replace/set, or move thumbnails between collections (action: add | remove | set | move_from).',
      inputSchema: {
        collectionId: z.string().trim().min(1).max(128),
        action: z.enum(['add', 'remove', 'set', 'move_from']),
        thumbnailIds: z.array(z.string().trim().min(1).max(160)).min(1).max(200),
        sourceCollectionId: z.string().trim().max(128).optional().describe('Required only when action is move_from.'),
      },
      annotations: { destructiveHint: false, idempotentHint: false },
    },
    async (args) => {
      if (args.action === 'move_from' && !args.sourceCollectionId) {
        return runWithAudit(ctx, 'organize_collection_thumbnails', ['collections:manage'], async () => ({
          result: formatToolError(
            'action="move_from" needs sourceCollectionId. Call list_collections to get board IDs.'
          ),
        }));
      }
      const required: McpPermission[] = ['collections:manage'];
      return runWithAudit(ctx, 'organize_collection_thumbnails', required, async () => {
        const res = await organizeBoardThumbnails(ctx.ownerUid, ctx.ownerEmail, {
          boardId: args.collectionId,
          action: args.action,
          thumbnailIds: args.thumbnailIds,
          sourceBoardId: args.sourceCollectionId,
        });
        if (!res) {
          return {
            affectedIds: [args.collectionId],
            result: formatToolError(`Target collection "${args.collectionId}" was not found.`),
          };
        }
        return {
          affectedIds: [res.board.id, ...args.thumbnailIds.slice(0, 10)],
          summary: `${args.action} ${args.thumbnailIds.length} thumbnail(s) on "${res.board.name}"`,
          result: formatToolJson({
            success: true,
            collection: res.board,
            ...(res.sourceBoard ? { sourceCollection: res.sourceBoard } : {}),
          }),
        };
      });
    }
  );

  }

  // 19. manage_categories
  server.registerTool(
    'manage_categories',
    {
      title: isPublic ? 'List Categories & Tags' : 'Manage Categories & Tags',
      description: isPublic
        ? 'List all categories and tag facet counts.'
        : 'List all categories and tag facet counts, or add, rename, or remove categories.',
      inputSchema: {
        action: z.enum(['list', 'add', 'rename', 'remove']),
        name: z.string().trim().max(60).optional(),
        newName: z.string().trim().max(60).optional(),
      },
      ...(isPublic ? { annotations: { readOnlyHint: true } } : {}),
    },
    async (args) => {
      const required: McpPermission[] =
        args.action === 'list' || isPublic ? ['thumbnails:read'] : ['tags_categories:manage'];
      return runWithAudit(ctx, 'manage_categories', required, async () => {
        if (isPublic && args.action !== 'list') {
          return {
            result: formatToolError(
              'Changing categories needs an API key or OAuth sign-in. This connection can only list categories.'
            ),
          };
        }
        if (args.action === 'list') {
          const [{ categories }, { facets }] = await Promise.all([
            getCategoriesCached(),
            getGalleryFacetsSnapshot(),
          ]);
          return {
            summary: `Listed ${categories.length} categories`,
            result: formatToolJson({
              categories,
              nicheAndTagCounts: facets.nicheCounts,
            }),
          };
        }
        if (args.action === 'add') {
          if (!args.name) return { result: formatToolError('Category "name" is required.') };
          const res = await addCategoryToList(args.name);
          return {
            summary: res.added ? `Added category "${args.name}"` : `Category "${args.name}" already exists`,
            result: formatToolJson({ success: true, added: res.added, categories: res.categories }),
          };
        }
        if (args.action === 'rename') {
          if (!args.name || !args.newName) {
            return { result: formatToolError('Both "name" and "newName" are required for rename.') };
          }
          const res = await renameCategoryEverywhere(args.name, args.newName);
          return {
            summary: `Renamed "${args.name}" to "${args.newName}" (${res.updatedThumbnails} items updated)`,
            result: formatToolJson({ success: true, ...res }),
          };
        }
        // remove
        if (!args.name) return { result: formatToolError('Category "name" is required.') };
        const res = await removeCategorySafely(args.name, { deleteOrphanedThumbnails: false });
        return {
          summary: `Removed category "${args.name}" (${res.strippedThumbnails} items updated)`,
          result: formatToolJson({ success: true, ...res }),
        };
      });
    }
  );

  // 20. extract_youtube_info
  server.registerTool(
    'extract_youtube_info',
    {
      title: 'Extract YouTube Video or Channel Info',
      description:
        'Extract thumbnail URLs, titles, creators, and view estimates from a YouTube video URL/ID or YouTube channel handle/URL (read-only preview before uploading).',
      inputSchema: {
        input: z.string().trim().min(2).max(500),
        limit: z.number().int().min(1).max(50).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'extract_youtube_info', ['thumbnails:read'], async () => {
        const vid = extractYouTubeVideoId(args.input);
        if (vid) {
          const details = await fetchYouTubeVideoDetailsBatch([vid]);
          return {
            summary: `Extracted YouTube video ${vid}`,
            result: formatToolJson({
              mode: 'single_video',
              videoId: vid,
              details: details[vid] || {
                videoId: vid,
                thumbnailUrl: `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`,
              },
            }),
          };
        }
        const channelRes = await extractYouTubeChannelOrVideo(args.input, args.limit ?? 20);
        if (!channelRes.success) {
          return { result: formatToolError(channelRes.error) };
        }
        return {
          summary: `Extracted ${channelRes.count} videos from ${channelRes.channel.name}`,
          result: formatToolJson({
            mode: 'channel',
            ...channelRes,
          }),
        };
      })
  );

  // 21. extract_pinterest_pins
  server.registerTool(
    'extract_pinterest_pins',
    {
      title: 'Extract Pinterest Pins',
      description:
        'Extract image URLs, titles, and suggested niches from one or more safe Pinterest pin URLs.',
      inputSchema: {
        url: z.string().trim().max(2048).optional(),
        urls: z.array(z.string().trim().max(2048)).max(20).optional(),
      },
      annotations: { readOnlyHint: true },
    },
    async (args) =>
      runWithAudit(ctx, 'extract_pinterest_pins', ['thumbnails:read'], async () => {
        const res = await extractPinterestPins({ url: args.url, urls: args.urls });
        if (res.error) return { result: formatToolError(res.error) };
        return {
          summary: `Extracted ${res.items.length} Pinterest pin(s)`,
          result: formatToolJson({ count: res.items.length, items: res.items }),
        };
      })
  );

  // 22. get_app_stats
  server.registerTool(
    'get_app_stats',
    {
      title: 'Get Application & Storage Statistics',
      description:
        'Retrieve overall ThumbFeed statistics including thumbnail/poster counts, favorites, trash count, collections count, category/tag facets, color library, and storage usage summary.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runWithAudit(ctx, 'get_app_stats', ['app:stats'], async () => {
        if (isPublic) {
          const [stats, { categories }] = await Promise.all([
            getGalleryAndStorageStats(),
            getCategoriesCached(),
          ]);
          return {
            summary: `Fetched public catalog stats (${stats.totalItems} active items)`,
            result: formatToolJson({
              catalog: {
                totalItems: stats.totalItems,
                thumbnailsCount: stats.thumbnailsCount,
                postersCount: stats.postersCount,
                favoritesCount: stats.favoritesCount,
                categoriesCount: categories.length,
              },
              topCreators: stats.topCreators,
              colorLibrary: stats.facets.colorLibrary,
              nicheCounts: stats.facets.nicheCounts,
            }),
          };
        }
        const [stats, boards, { categories }] = await Promise.all([
          getGalleryAndStorageStats(),
          getUserBoards(ctx.ownerUid, ctx.ownerEmail),
          getCategoriesCached(),
        ]);
        return {
          summary: `Fetched app stats (${stats.totalItems} active items, ${boards.length} collections)`,
          result: formatToolJson({
            catalog: {
              totalItems: stats.totalItems,
              thumbnailsCount: stats.thumbnailsCount,
              postersCount: stats.postersCount,
              favoritesCount: stats.favoritesCount,
              trashCount: stats.trashCount,
              collectionsCount: boards.length,
              categoriesCount: categories.length,
            },
            topCreators: stats.topCreators,
            colorLibrary: stats.facets.colorLibrary,
            nicheCounts: stats.facets.nicheCounts,
            storage: stats.storage,
          }),
        };
      })
  );

  // 23. get_app_settings
  server.registerTool(
    'get_app_settings',
    {
      title: 'Get Application Settings & Capabilities',
      description:
        'Retrieve permitted non-security ThumbFeed MCP settings, supported capabilities, and active API key permissions.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () =>
      runWithAudit(ctx, 'get_app_settings', ['app:stats'], async () => {
        const availableToolsCount = isPublic
          ? MCP_TOOL_CATALOG.filter(
              (t) =>
                !PUBLIC_OMITTED_TOOLS.has(t.name) &&
                t.requiredPermissions.every((p) => ctx.permissions.has(p))
            ).length
          : MCP_TOOL_CATALOG.length;
        return {
          summary: 'Fetched permitted app settings and capabilities',
          result: formatToolJson({
            server: {
              name: 'thumbfeed-mcp',
              version: '1.0.0',
              enabled: ctx.settings.enabled,
              allowPublicReadOnly: ctx.settings.allowPublicReadOnly,
              defaultRateLimitPerMin: ctx.settings.defaultRateLimitPerMin,
              allowOriginalImageUrls: ctx.settings.allowOriginalImageUrls,
              updatedAt: ctx.settings.updatedAt,
            },
            auth: isPublic
              ? {
                  mode: 'public-readonly',
                  grantedPermissions: Array.from(ctx.permissions),
                }
              : {
                  mode: 'authenticated',
                  keyId: ctx.keyId,
                  keyName: ctx.keyName,
                  ownerEmail: ctx.ownerEmail,
                  grantedPermissions: Array.from(ctx.permissions),
                },
            capabilities: {
              totalTools: availableToolsCount,
              permanentDeleteAllowedForAgents: false,
              visualAnalysisSupported: true,
              youtubeAndPinterestExtraction: true,
            },
          }),
        };
      })
  );

  if (!isPublic) {
  // 24. update_app_settings
  server.registerTool(
    'update_app_settings',
    {
      title: 'Update Permitted App Settings',
      description:
        'Modify permitted non-security MCP settings (defaultRateLimitPerMin or allowOriginalImageUrls). Keys, permissions, and security controls cannot be altered by agents.',
      inputSchema: {
        defaultRateLimitPerMin: z.number().int().min(10).max(600).optional(),
        allowOriginalImageUrls: z.boolean().optional(),
      },
    },
    async (args) =>
      runWithAudit(ctx, 'update_app_settings', ['app:settings'], async () => {
        const updated = await updateMcpSettings(
          {
            defaultRateLimitPerMin: args.defaultRateLimitPerMin,
            allowOriginalImageUrls: args.allowOriginalImageUrls,
          },
          `mcp:${ctx.keyName}`
        );
        return {
          summary: 'Updated permitted MCP settings',
          result: formatToolJson({
            success: true,
            settings: {
              enabled: updated.enabled,
              defaultRateLimitPerMin: updated.defaultRateLimitPerMin,
              allowOriginalImageUrls: updated.allowOriginalImageUrls,
              updatedAt: updated.updatedAt,
            },
          }),
        };
      })
  );
  }

  // --- Interactive MCP Apps UI Gallery Tools & Resource (SEP-1865) ---
  const widgetCsp = buildGalleryWidgetCsp(ctx.originUrl);
  const widgetMeta = {
    ui: {
      csp: widgetCsp,
      prefersBorder: false,
    },
    'openai/widgetCSP': {
      connect_domains: widgetCsp.connectDomains,
      resource_domains: widgetCsp.resourceDomains,
    },
  };

  registerAppResource(
    server,
    'ThumbFeed Interactive Gallery',
    THUMBFEED_GALLERY_RESOURCE_URI,
    {
      title: 'ThumbFeed Interactive Gallery',
      description:
        'Interactive thumbnail gallery and detail preview UI for MCP Apps hosts such as Claude.',
      mimeType: RESOURCE_MIME_TYPE,
      _meta: widgetMeta,
    },
    async () => ({
      contents: [
        {
          uri: THUMBFEED_GALLERY_RESOURCE_URI,
          mimeType: RESOURCE_MIME_TYPE,
          text: buildThumbFeedGalleryWidgetHtml(),
          _meta: widgetMeta,
        },
      ],
    })
  );

  // ChatGPT only renders a widget when the template resource uses the Skybridge
  // MIME type. Same HTML, separate URI.
  server.registerResource(
    'thumbfeed-gallery-chatgpt',
    CHATGPT_GALLERY_RESOURCE_URI,
    {
      title: 'ThumbFeed Interactive Gallery (ChatGPT)',
      description:
        'Interactive thumbnail gallery for ChatGPT apps. Renders ThumbFeed results inside the conversation.',
      mimeType: CHATGPT_WIDGET_MIME,
      _meta: widgetMeta,
    },
    async () => ({
      contents: [
        {
          uri: CHATGPT_GALLERY_RESOURCE_URI,
          mimeType: CHATGPT_WIDGET_MIME,
          text: buildThumbFeedGalleryWidgetHtml(),
          _meta: widgetMeta,
        },
      ],
    })
  );

  const galleryToolUiMeta = {
    ui: {
      resourceUri: THUMBFEED_GALLERY_RESOURCE_URI,
      visibility: ['model', 'app'] as Array<'model' | 'app'>,
    },
    'openai/outputTemplate': CHATGPT_GALLERY_RESOURCE_URI,
    'openai/widgetAccessible': true,
    'openai/widgetDescription':
      'Shows ThumbFeed thumbnail images as a gallery. Users can open one for details.',
    'openai/toolInvocation/invoking': 'Loading thumbnails…',
    'openai/toolInvocation/invoked': 'Thumbnails ready',
  };

  // 25. show_thumbnail_gallery
  registerAppTool(
    server,
    'show_thumbnail_gallery',
    {
      title: 'Show Interactive Thumbnail Gallery',
      description:
        'Show 1-24 thumbnails to the user as a visual gallery in chat, with titles, creators, notes, and links. Use this when the user asks to see, compare, or browse results. For exactly one large item use show_thumbnail. This tool shows images; it does not return pixels for your own analysis.',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(24),
        title: z.string().trim().max(120).optional(),
        notes: z.record(z.string(), z.string().max(400)).optional(),
        layout: z.enum(['grid-2', 'grid-3', 'compact']).optional(),
        page: z.number().int().min(0).max(50).optional(),
        pageSize: z.number().int().min(1).max(24).optional(),
      },
      annotations: { readOnlyHint: true },
      _meta: galleryToolUiMeta,
    },
    async (args) =>
      runWithAudit(ctx, 'show_thumbnail_gallery', ['thumbnails:read'], async () => {
        const orderedUniqueIds = Array.from(new Set(args.ids)).slice(0, 24);
        const pageSize = args.pageSize ?? 12;
        const page = args.page ?? 0;
        const offset = page * pageSize;
        const pageIds = orderedUniqueIds.slice(offset, offset + pageSize);

        const fetchedItems = await getGalleryItemsByIds(pageIds);
        const byId = new Map(fetchedItems.map((it) => [it.id, it]));
        const notFoundIds: string[] = [];
        const items = pageIds
          .map((id) => {
            const item = byId.get(id);
            if (!item) {
              notFoundIds.push(id);
              return null;
            }
            const sanitized = sanitizeThumbnailForAgent(item, ctx);
            const note = args.notes?.[item.id]?.trim();
            return {
              ...sanitized,
              ...(note ? { note } : {}),
            };
          })
          .filter((x): x is NonNullable<typeof x> => Boolean(x));

        if (items.length === 0) {
          return {
            affectedIds: pageIds,
            result: formatToolError('None of the requested thumbnails were found.'),
          };
        }

        const galleryTitle = args.title?.trim() || 'ThumbFeed Thumbnail Inspirations';
        const structuredContent = {
          mode: 'gallery' as const,
          galleryTitle,
          layout: args.layout || 'grid-3',
          page,
          pageSize,
          totalCount: orderedUniqueIds.length,
          allIds: orderedUniqueIds,
          notesMap: args.notes || {},
          originUrl: ctx.originUrl,
          canDownloadOriginal:
            ctx.permissions.has('thumbnails:view_original') &&
            ctx.settings.allowOriginalImageUrls,
          notFoundIds,
          items,
        };

        const textFallbackLines = items.map(
          (it, idx) =>
            `${offset + idx + 1}. **${it.title}**${it.creator ? ` — ${it.creator}` : ''}${
              it.viewsEstimate ? ` (${it.viewsEstimate} views)` : ''
            }\n   - Open in ThumbFeed: ${it.thumbFeedUrl}${
              it.previewUrl ? `\n   - Preview URL: ${it.previewUrl}` : ''
            }${it.note ? `\n   - Note: ${it.note}` : ''}`
        );

        return {
          affectedIds: items.map((i) => i.id),
          summary: `Displayed ${items.length} thumbnail(s) in interactive gallery`,
          result: {
            content: [
              {
                type: 'text' as const,
                text: `${galleryTitle} (${items.length} of ${orderedUniqueIds.length}):\n\n${textFallbackLines.join(
                  '\n\n'
                )}`,
              },
            ],
            structuredContent,
            _meta: galleryToolUiMeta,
          },
        };
      })
  );

  // 26. show_thumbnail
  registerAppTool(
    server,
    'show_thumbnail',
    {
      title: 'Show Thumbnail Detail Card',
      description:
        'Show one thumbnail to the user as a large detail card with colours, notes, and links. Use this for a single item. For two or more items use show_thumbnail_gallery. To analyse pixels yourself use get_thumbnail_image.',
      inputSchema: {
        id: z.string().trim().min(1).max(160),
        note: z.string().trim().max(600).optional(),
        quality: z.enum(['preview', 'original']).optional(),
      },
      annotations: { readOnlyHint: true },
      _meta: galleryToolUiMeta,
    },
    async (args) => {
      const requestedOriginal = args.quality === 'original';
      const required: McpPermission[] = requestedOriginal
        ? ['thumbnails:read', 'thumbnails:view_original']
        : ['thumbnails:read'];
      return runWithAudit(ctx, 'show_thumbnail', required, async () => {
        const item = await getGalleryItemById(args.id);
        if (!item) {
          return {
            affectedIds: [args.id],
            result: notFoundThumbnail(args.id),
          };
        }
        const sanitized = sanitizeThumbnailForAgent(item, ctx);
        const note = args.note?.trim();
        const enriched = {
          ...sanitized,
          ...(note ? { note } : {}),
        };
        const structuredContent = {
          mode: 'detail' as const,
          galleryTitle: item.title || 'Thumbnail Preview',
          page: 0,
          pageSize: 1,
          totalCount: 1,
          originUrl: ctx.originUrl,
          canDownloadOriginal:
            ctx.permissions.has('thumbnails:view_original') &&
            ctx.settings.allowOriginalImageUrls,
          items: [enriched],
        };

        return {
          affectedIds: [item.id],
          summary: `Displayed detail card for "${item.title}"`,
          result: {
            content: [
              {
                type: 'text' as const,
                text: `**${item.title}**${item.creator ? ` by ${item.creator}` : ''}\n- Open in ThumbFeed: ${
                  enriched.thumbFeedUrl
                }${enriched.previewUrl ? `\n- Preview URL: ${enriched.previewUrl}` : ''}${
                  note ? `\n- Note: ${note}` : ''
                }`,
              },
            ],
            structuredContent,
            _meta: galleryToolUiMeta,
          },
        };
      });
    }
  );

  // 27. refresh_thumbnail_urls (Supports automatic expired-URL recovery in open gallery widgets)
  registerAppTool(
    server,
    'refresh_thumbnail_urls',
    {
      title: 'Refresh Signed Thumbnail URLs',
      description:
        'Re-mint fresh signed preview and original image URLs for up to 24 thumbnails (also invoked by the interactive gallery widget when image URLs expire).',
      inputSchema: {
        ids: z.array(z.string().trim().min(1).max(160)).min(1).max(24),
      },
      annotations: { readOnlyHint: true },
      _meta: galleryToolUiMeta,
    },
    async (args) =>
      runWithAudit(ctx, 'refresh_thumbnail_urls', ['thumbnails:read'], async () => {
        const uniqueIds = Array.from(new Set(args.ids)).slice(0, 24);
        const items = (await getGalleryItemsByIds(uniqueIds)).map((it) => {
          const urls = resolveAccessibleUrls(it, ctx);
          return {
            id: it.id,
            thumbFeedUrl: buildThumbFeedItemUrl(ctx.originUrl, it.id),
            ...urls,
          };
        });
        const payload = { count: items.length, items };
        return {
          affectedIds: items.map((i) => i.id),
          summary: `Refreshed signed URLs for ${items.length} thumbnail(s)`,
          result: {
            content: [{ type: 'text' as const, text: JSON.stringify(payload, null, 2) }],
            structuredContent: payload,
          },
        };
      })
  );

  // --- MCP Resources ---
  server.registerResource(
    'capabilities',
    'thumbfeed://capabilities',
    {
      title: 'ThumbFeed MCP Capabilities',
      description: 'Active permissions and supported operations for this ThumbFeed MCP connection.',
      mimeType: 'application/json',
    },
    async () => ({
      contents: [
        {
          uri: 'thumbfeed://capabilities',
          mimeType: 'application/json',
          text: JSON.stringify(
            {
              server: 'thumbfeed-mcp',
              version: '1.0.0',
              grantedPermissions: Array.from(ctx.permissions),
              tools: MCP_TOOL_CATALOG.filter(
                (t) =>
                  (!isPublic || !PUBLIC_OMITTED_TOOLS.has(t.name)) &&
                  t.requiredPermissions.every((p) => ctx.permissions.has(p))
              ),
            },
            null,
            2
          ),
        },
      ],
    })
  );

  server.registerResource(
    'stats',
    'thumbfeed://stats',
    {
      title: 'ThumbFeed Library Statistics',
      description: 'Catalog counts, niches, color distribution, and storage overview.',
      mimeType: 'application/json',
    },
    async () => {
      if (!ctx.permissions.has('app:stats')) {
        throw new Error('Permission denied: requires app:stats');
      }
      const stats = await getGalleryAndStorageStats();
      const payload = isPublic
        ? {
            totalItems: stats.totalItems,
            thumbnailsCount: stats.thumbnailsCount,
            postersCount: stats.postersCount,
            favoritesCount: stats.favoritesCount,
            topCreators: stats.topCreators,
            facets: stats.facets,
          }
        : stats;
      return {
        contents: [
          {
            uri: 'thumbfeed://stats',
            mimeType: 'application/json',
            text: JSON.stringify(payload, null, 2),
          },
        ],
      };
    }
  );

  server.registerResource(
    'categories',
    'thumbfeed://categories',
    {
      title: 'ThumbFeed Categories',
      description: 'Available categories and facet counts.',
      mimeType: 'application/json',
    },
    async () => {
      if (!ctx.permissions.has('thumbnails:read')) {
        throw new Error('Permission denied: requires thumbnails:read');
      }
      const [{ categories }, { facets }] = await Promise.all([
        getCategoriesCached(),
        getGalleryFacetsSnapshot(),
      ]);
      return {
        contents: [
          {
            uri: 'thumbfeed://categories',
            mimeType: 'application/json',
            text: JSON.stringify({ categories, counts: facets.nicheCounts }, null, 2),
          },
        ],
      };
    }
  );

  if (!isPublic) {
  server.registerResource(
    'collections',
    'thumbfeed://collections',
    {
      title: 'User Collections',
      description: 'Saved collection boards belonging to the authenticated API key owner.',
      mimeType: 'application/json',
    },
    async () => {
      if (!ctx.permissions.has('thumbnails:read')) {
        throw new Error('Permission denied: requires thumbnails:read');
      }
      const boards = await getUserBoards(ctx.ownerUid, ctx.ownerEmail);
      return {
        contents: [
          {
            uri: 'thumbfeed://collections',
            mimeType: 'application/json',
            text: JSON.stringify(boards, null, 2),
          },
        ],
      };
    }
  );
  }

  server.registerResource(
    'thumbnail-detail',
    new ResourceTemplate('thumbfeed://thumbnail/{id}', {
      list: undefined,
    }),
    {
      title: 'Thumbnail Metadata Resource',
      description: 'Read structured metadata for a specific thumbnail by ID.',
      mimeType: 'application/json',
    },
    async (uri, variables) => {
      if (!ctx.permissions.has('thumbnails:read')) {
        throw new Error('Permission denied: requires thumbnails:read');
      }
      const id = String(variables.id || '').trim();
      const item = await getGalleryItemById(id);
      if (!item) {
        throw new Error(`Thumbnail "${id}" not found`);
      }
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: 'application/json',
            text: JSON.stringify(sanitizeThumbnailForAgent(item, ctx), null, 2),
          },
        ],
      };
    }
  );

  return server;
}
