import crypto from 'node:crypto';
import { z } from 'zod';
import { extractColorProfile } from './colorExtract';
import { withDimensions } from './dimensions';
import { isR2Configured, uploadToR2, deleteFromR2, getR2Config } from './r2';
import { saveGalleryItems, invalidateGalleryCache } from './galleryService';
import { ThumbnailItem } from './types';
import { isSafeExternalHttpUrl } from './urlSafety';
import { safeExternalFetch, readResponseBufferWithLimit } from './ssrfFetch';
import { fetchYouTubeVideoDetailsBatch, YouTubeVideoDetail } from './extractorsService';
import { formatShortViews, formatPublishedExactDate } from './formatViews';
import {
  getYouTubeVideoIdFromItem,
  isPlaceholderCreator,
  isPlaceholderTitle,
} from './youtubeMetadataCache';

export const MAX_UPLOAD_IMAGE_BYTES = 15 * 1024 * 1024;
export const MAX_MCP_UPLOAD_IMAGE_BYTES = 10 * 1024 * 1024;
export const MAX_BATCH_UPLOAD_ITEMS = 100;
const ALLOWED_SHARP_FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'avif']);

export const uploadItemSchema = z.object({
  id: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,128}$/).optional(),
  kind: z.enum(['thumbnail', 'poster']).optional(),
  videoId: z.string().trim().regex(/^[a-zA-Z0-9_-]{1,64}$/).optional(),
  imageUrl: z.string().trim().min(1).max(20 * 1024 * 1024),
  fallbackImageUrls: z.array(z.string().trim().max(2048)).max(10).optional(),
  sourceUrl: z.string().trim().max(2048).transform((v) => v.slice(0, 2048)).optional(),
  title: z
    .string()
    .trim()
    .max(2000)
    .transform((v) => v.slice(0, 180) || 'Thumbnail')
    .default('Thumbnail'),
  creator: z
    .string()
    .trim()
    .max(500)
    .transform((v) => v.slice(0, 100))
    .optional(),
  niche: z
    .string()
    .trim()
    .max(120)
    .transform((v) => v.slice(0, 60))
    .optional(),
  tags: z
    .array(z.string().trim().max(120).transform((v) => v.slice(0, 60)))
    .max(25)
    .optional(),
  styles: z.array(z.string().trim().max(80)).max(15).optional(),
  views: z.string().trim().max(40).optional(),
  viewsEstimate: z.string().trim().max(40).optional(),
  publishedTime: z.string().trim().max(60).optional(),
  ocrText: z.string().trim().max(2000).optional(),
  searchKeywords: z.string().trim().max(2000).optional(),
  isFavorite: z.boolean().optional(),
});

export type UploadItemInput = z.infer<typeof uploadItemSchema>;

function sanitizeFilename(title: string, videoId: string): string {
  const cleanTitle = title
    .replace(/[^a-zA-Z0-9_\-\s]/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, 40);

  const cleanVid = (videoId || 'thumb').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32) || 'thumb';
  const randSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
  if (cleanTitle) {
    return `${cleanTitle}_${cleanVid}_${randSuffix}.jpg`;
  }
  return `thumb_${cleanVid}_${randSuffix}.jpg`;
}

function expandPinimgFallbacks(rawUrl: string, pushUrl: (u: string) => void): void {
  try {
    const parsed = new URL(rawUrl);
    if (!parsed.hostname.toLowerCase().endsWith('.pinimg.com')) return;
    const sizeDirs = ['/originals/', '/1200x/', '/736x/', '/564x/', '/600x/', '/474x/'];
    const matchedDir = sizeDirs.find((dir) => parsed.pathname.includes(dir));
    if (!matchedDir) return;

    const targetDirs = ['/1200x/', '/736x/', '/564x/', '/originals/', '/474x/'].filter(
      (d) => d !== matchedDir
    );
    const hasNonJpgExt = /\.(png|webp)(?:$|\?)/i.test(rawUrl);
    for (const dir of targetDirs) {
      const swapped = rawUrl.replace(matchedDir, dir);
      pushUrl(swapped);
      if (hasNonJpgExt && dir !== '/originals/') {
        pushUrl(swapped.replace(/\.(png|webp)(?=$|\?)/i, '.jpg'));
      }
    }
  } catch {}
}

async function isDecodableNonTrivialImage(buffer: Buffer): Promise<boolean> {
  try {
    const sharpMod: any = await import('sharp').then((m: any) => m.default || m);
    const meta = await sharpMod(buffer).metadata();
    return Boolean(
      meta?.format &&
        ALLOWED_SHARP_FORMATS.has(String(meta.format).toLowerCase()) &&
        (meta.width ?? 0) > 1 &&
        (meta.height ?? 0) > 1
    );
  } catch {
    return false;
  }
}

export async function fetchUploadImageBuffer(
  imageUrl: string,
  videoId?: string,
  maxBytes = MAX_UPLOAD_IMAGE_BYTES,
  fallbackUrls?: string[]
): Promise<Buffer | null> {
  if (imageUrl.startsWith('data:image/')) {
    const matches = imageUrl.match(/^data:(image\/(?:png|jpeg|jpg|webp|gif|avif));base64,([A-Za-z0-9+/=]+)$/i);
    if (matches && matches[2].length <= maxBytes * 1.4) {
      const buffer = Buffer.from(matches[2], 'base64');
      if (buffer.length > 0 && buffer.length <= maxBytes) {
        return buffer;
      }
    }
    return null;
  }

  const urlsToTry: string[] = [];
  const pushUrl = (u: string) => {
    if (u && !urlsToTry.includes(u) && urlsToTry.length < 8) urlsToTry.push(u);
  };

  const orderedSources = [imageUrl, ...(Array.isArray(fallbackUrls) ? fallbackUrls : [])];
  for (const candidate of orderedSources) {
    if (typeof candidate === 'string' && isSafeExternalHttpUrl(candidate)) {
      if (candidate.includes('.pinimg.com/') && candidate.includes('/600x/')) {
        pushUrl(candidate.replace('/600x/', '/564x/'));
      }
      pushUrl(candidate);
      expandPinimgFallbacks(candidate, pushUrl);
    }
  }

  const cleanVid = videoId?.replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleanVid && cleanVid.length === 11) {
    pushUrl(`https://i.ytimg.com/vi/${cleanVid}/maxresdefault.jpg`);
    pushUrl(`https://i.ytimg.com/vi/${cleanVid}/sddefault.jpg`);
    pushUrl(`https://i.ytimg.com/vi/${cleanVid}/hqdefault.jpg`);
  }

  for (const url of urlsToTry) {
    try {
      const parsedHost = new URL(url).hostname.toLowerCase();
      const isPinimg = parsedHost.endsWith('.pinimg.com');
      const res = await safeExternalFetch(url, {
        timeoutMs: 6500,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
          'Accept-Language': 'en-US,en;q=0.9',
          ...(isPinimg ? { Referer: 'https://www.pinterest.com/' } : {}),
        },
      });
      if (res.ok) {
        if (res.url && !isSafeExternalHttpUrl(res.url)) continue;
        const contentType = (res.headers.get('content-type') || '').toLowerCase();
        if (!contentType.startsWith('image/') || contentType.includes('svg')) continue;
        const buffer = await readResponseBufferWithLimit(res, maxBytes);
        if ((buffer.length > 256 || url.includes('hqdefault')) && (await isDecodableNonTrivialImage(buffer))) {
          return buffer;
        }
      }
    } catch {
      // try next URL
    }
  }

  return null;
}

export async function decodeAndOptimizeImage(input: Buffer, isPoster: boolean): Promise<{
  optimizedJpg: Buffer;
  smallWebp: Buffer | null;
  width?: number;
  height?: number;
  imageHash: string;
}> {
  const sharpMod: any = await import('sharp').then((m: any) => m.default || m);
  const meta = await sharpMod(input).metadata();
  if (
    !meta?.format ||
    !ALLOWED_SHARP_FORMATS.has(String(meta.format).toLowerCase()) ||
    !meta.width ||
    !meta.height ||
    meta.width <= 1 ||
    meta.height <= 1
  ) {
    throw new Error('Unsupported or invalid image payload');
  }

  const matteColor = isPoster ? '#000000' : '#090a0d';
  const maxSide = isPoster ? 1000 : 1280;

  const optimizedJpg = await sharpMod(input)
    .resize({ width: maxSide, height: maxSide, fit: 'inside', withoutEnlargement: true })
    .flatten({ background: matteColor })
    .jpeg({ quality: 82, mozjpeg: true })
    .toBuffer();

  if (!optimizedJpg || optimizedJpg.length === 0) {
    throw new Error('Failed to encode optimized JPEG');
  }

  let smallWebp: Buffer | null = null;
  try {
    smallWebp = await sharpMod(input)
      .resize({ width: 400, withoutEnlargement: true })
      .webp({ quality: 75 })
      .toBuffer();
  } catch {
    smallWebp = null;
  }

  const imageHash = crypto.createHash('sha256').update(optimizedJpg).digest('hex').slice(0, 32);

  return {
    optimizedJpg,
    smallWebp,
    width: meta.width,
    height: meta.height,
    imageHash,
  };
}

export async function processAndUploadThumbnails(
  validatedItems: UploadItemInput[],
  options?: { maxImageBytes?: number }
) {
  const maxBytes = options?.maxImageBytes ?? MAX_UPLOAD_IMAGE_BYTES;
  const r2Ready = isR2Configured();
  const r2Config = getR2Config();
  const uploadedResults: Record<string, unknown>[] = [];
  const itemsToPersist: ThumbnailItem[] = [];
  const uploadedR2Keys: string[] = [];
  const warnings: string[] = [];

  // Enrich any YouTube upload items missing real views, upload date, title, or creator
  const ytDetailsById: Record<string, YouTubeVideoDetail> = {};
  const ytIdsToEnrich = Array.from(
    new Set(
      validatedItems
        .map((item) => {
          const isPoster =
            item.kind === 'poster' ||
            Boolean(item.id?.startsWith('poster-')) ||
            item.niche === 'Cinema';
          if (isPoster) return null;
          const vid =
            item.videoId ||
            getYouTubeVideoIdFromItem({
              id: item.id,
              kind: item.kind,
              imageUrl: item.imageUrl,
              sourceUrl: item.sourceUrl,
            });
          if (!vid) return null;
          const missingViews = !(item.views || item.viewsEstimate || '').trim();
          const missingDate = !(item.publishedTime || '').trim();
          const weakMeta = isPlaceholderTitle(item.title) || isPlaceholderCreator(item.creator);
          return missingViews || missingDate || weakMeta ? vid : null;
        })
        .filter((v): v is string => Boolean(v))
    )
  );

  for (let i = 0; i < ytIdsToEnrich.length; i += 50) {
    const batch = ytIdsToEnrich.slice(i, i + 50);
    try {
      const fetched = await fetchYouTubeVideoDetailsBatch(batch);
      Object.assign(ytDetailsById, fetched);
    } catch {
      // Fallback gracefully when YouTube metadata fetch fails
    }
  }

  const CONCURRENCY = 4;
  for (let i = 0; i < validatedItems.length; i += CONCURRENCY) {
    const chunk = validatedItems.slice(i, i + CONCURRENCY);
    await Promise.all(
      chunk.map(async (item) => {
        try {
          const isPoster =
            item.kind === 'poster' ||
            Boolean(item.id?.startsWith('poster-')) ||
            item.niche === 'Cinema';
          const vId =
            item.videoId ||
            item.id?.replace(/^(thumb-yt-|thumb-pin-|pin-|poster-)/, '') ||
            (isPoster ? 'poster' : 'thumb');
          const cleanTitle =
            (item.title || (isPoster ? 'poster' : 'thumb'))
              .replace(/[^a-zA-Z0-9_\-\s]/g, '')
              .trim()
              .replace(/\s+/g, '_')
              .slice(0, 40) || (isPoster ? 'poster' : 'thumb');
          const randSuffix = crypto.randomUUID().replace(/-/g, '').slice(0, 8);

          const storagePath = isPoster
            ? `posters/poster_${cleanTitle}_${randSuffix}.jpg`
            : sanitizeFilename(item.title || 'Thumbnail', vId);

          let finalPublicUrl = isSafeExternalHttpUrl(item.imageUrl) ? item.imageUrl : '';
          let thumbSmallUrl: string | null = null;
          let uploadSuccess = false;
          let colors: string[] = [];
          let colorFamilies: string[] = [];
          let dimensions: { width: number; height: number } | null = null;

          const rawBuffer = await fetchUploadImageBuffer(
            item.imageUrl,
            item.videoId,
            maxBytes,
            item.fallbackImageUrls
          );
          if (!rawBuffer) {
            warnings.push(
              `Skipped "${item.title || vId}": image could not be fetched or exceeded ${Math.round(maxBytes / (1024 * 1024))}MB limit.`
            );
            return;
          }

          const decoded = await decodeAndOptimizeImage(rawBuffer, isPoster);
          if (decoded.width && decoded.height) {
            dimensions = { width: decoded.width, height: decoded.height };
          }

          if (!isPoster) {
            const profile = await extractColorProfile(rawBuffer);
            colors = profile.colors;
            colorFamilies = profile.families;
          }

          if (r2Ready) {
            const r2Result = await uploadToR2({
              key: storagePath,
              buffer: decoded.optimizedJpg,
              contentType: 'image/jpeg',
              cacheControl: 'public, max-age=31536000, immutable',
            });
            finalPublicUrl = r2Result.publicUrl;
            uploadedR2Keys.push(r2Result.key);
            uploadSuccess = true;

            if (decoded.smallWebp) {
              try {
                const smallPath = `small/${storagePath.replace(/\.[^/.]+$/, '')}.webp`;
                const r2SmallResult = await uploadToR2({
                  key: smallPath,
                  buffer: decoded.smallWebp,
                  contentType: 'image/webp',
                  cacheControl: 'public, max-age=31536000, immutable',
                });
                thumbSmallUrl = r2SmallResult.publicUrl;
                uploadedR2Keys.push(r2SmallResult.key);
              } catch {
                warnings.push(`Small preview upload failed for "${item.title || vId}".`);
              }
            }
          } else if (!finalPublicUrl) {
            warnings.push(`Cloud storage is not connected for uploaded file "${item.title || vId}".`);
            return;
          }

          const matchedYtId = !isPoster
            ? item.videoId ||
              getYouTubeVideoIdFromItem({
                id: item.id,
                kind: item.kind,
                imageUrl: item.imageUrl,
                sourceUrl: item.sourceUrl,
              }) ||
              undefined
            : undefined;
          const ytDetail = matchedYtId ? ytDetailsById[matchedYtId] : undefined;

          const resolvedTitle =
            !isPlaceholderTitle(item.title)
              ? item.title
              : ytDetail?.title && !isPlaceholderTitle(ytDetail.title)
                ? ytDetail.title
                : item.title || (isPoster ? 'Movie Poster' : 'Thumbnail');

          const resolvedCreator =
            !isPlaceholderCreator(item.creator)
              ? item.creator!
              : ytDetail?.creator && !isPlaceholderCreator(ytDetail.creator)
                ? ytDetail.creator
                : item.creator || (isPoster ? 'Cinema' : 'YouTube Creator');

          const rawViews =
            (ytDetail?.source === 'youtube-api-v3' && ytDetail.views) ||
            item.views ||
            item.viewsEstimate ||
            ytDetail?.views ||
            '';
          const viewsValue = rawViews
            ? formatShortViews(rawViews) || rawViews.trim().slice(0, 32)
            : undefined;

          const resolvedPublishedTime =
            ((ytDetail?.source === 'youtube-api-v3' && ytDetail.publishedTime) ||
              item.publishedTime ||
              ytDetail?.publishedTime ||
              '').trim() || undefined;

          const assignedId = isPoster
            ? item.id && item.id.startsWith('poster-')
              ? item.id
              : `poster-${randSuffix}`
            : matchedYtId
              ? `thumb-yt-${matchedYtId}`
              : item.id || `thumb-${randSuffix}`;

          const formattedNoteDate = resolvedPublishedTime
            ? formatPublishedExactDate(resolvedPublishedTime) || resolvedPublishedTime
            : '';
          const baseNote = isPoster
            ? 'Uploaded movie poster.'
            : formattedNoteDate
              ? `Published: ${formattedNoteDate}`
              : '';
          const notes = withDimensions(baseNote, dimensions?.width, dimensions?.height);
          const safeSource =
            item.sourceUrl && isSafeExternalHttpUrl(item.sourceUrl)
              ? item.sourceUrl
              : matchedYtId
                ? `https://www.youtube.com/watch?v=${matchedYtId}`
                : finalPublicUrl;

          const record: ThumbnailItem = {
            id: assignedId,
            kind: isPoster ? 'poster' : 'thumbnail',
            title: resolvedTitle,
            creator: resolvedCreator,
            imageUrl: finalPublicUrl,
            sourceUrl: safeSource,
            niche: isPoster ? 'Cinema' : item.niche || '',
            styles: (item.styles && item.styles.length > 0
              ? item.styles
              : ['Face Close-up', 'High-Contrast Glow']) as ThumbnailItem['styles'],
            tags:
              item.tags && item.tags.length > 0
                ? item.tags
                : isPoster
                  ? ['Movie Poster', 'Cinema']
                  : item.niche
                    ? [item.niche]
                    : [],
            colors,
            thumbSmallUrl: thumbSmallUrl || undefined,
            width: dimensions?.width,
            height: dimensions?.height,
            ocrText: item.ocrText,
            searchKeywords: item.searchKeywords || undefined,
            viewsEstimate: viewsValue,
            publishedTime: resolvedPublishedTime,
            ytMetaSource: ytDetail?.source,
            ytMetaUpdatedAt: ytDetail ? new Date().toISOString() : undefined,
            breakdownNotes: notes,
            source: r2Ready ? 'r2-storage' : 'upload',
            createdAt: new Date().toISOString(),
            isFavorite: item.isFavorite,
            imageHash: decoded.imageHash,
          };

          const cleanRecord = Object.fromEntries(
            Object.entries(record).filter(([, value]) => value !== undefined)
          ) as ThumbnailItem;

          itemsToPersist.push(cleanRecord);

          uploadedResults.push({
            id: assignedId,
            originalId: item.id,
            kind: isPoster ? 'poster' : 'thumbnail',
            videoId: matchedYtId || item.videoId,
            title: record.title,
            creator: record.creator,
            sourceUrl: record.sourceUrl,
            niche: record.niche,
            tags: record.tags,
            searchKeywords: record.searchKeywords,
            views: viewsValue,
            viewsEstimate: viewsValue,
            publishedTime: resolvedPublishedTime,
            ytMetaSource: record.ytMetaSource,
            ytMetaUpdatedAt: record.ytMetaUpdatedAt,
            source: record.source,
            uploadedToBucket: uploadSuccess,
            imageUrl: finalPublicUrl,
            thumbSmallUrl,
            colors,
            colorFamilies,
            width: dimensions?.width,
            height: dimensions?.height,
            dbSaved: true,
          });
        } catch (itemErr) {
          warnings.push(
            `Rejected "${item.title || 'item'}": ${itemErr instanceof Error ? itemErr.message : 'invalid image'}`
          );
        }
      })
    );
  }

  let catalogPersistFailed = false;
  if (itemsToPersist.length > 0) {
    const persisted = await saveGalleryItems(itemsToPersist);
    if (!persisted) {
      catalogPersistFailed = true;
      await Promise.all(uploadedR2Keys.map((k) => deleteFromR2(k).catch(() => false)));
    }
  }

  invalidateGalleryCache();

  return {
    success: !catalogPersistFailed && itemsToPersist.length > 0,
    catalogPersistFailed,
    rolledBackKeys: catalogPersistFailed ? uploadedR2Keys.length : 0,
    bucket: r2Ready ? r2Config.bucketName : 'local-storage',
    storageProvider: r2Ready ? 'cloudflare-r2' : 'server-storage',
    count: uploadedResults.length,
    allDbSaved: !catalogPersistFailed && itemsToPersist.length > 0,
    warnings: warnings.length > 0 ? warnings : undefined,
    items: uploadedResults,
    savedItems: itemsToPersist,
  };
}
