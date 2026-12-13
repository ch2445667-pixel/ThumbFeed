import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { fetchYouTubeVideoDetailsBatch } from '@/lib/extractorsService';
import { getAllGalleryItems, updateGalleryYouTubeMetadataBatch, YouTubeGalleryMetadataPatch } from '@/lib/galleryService';
import { getYouTubeVideoIdFromItem } from '@/lib/youtubeMetadataCache';
import { getYouTubeApiKey } from '@/lib/youtubeConfig';
import {
  requireAdmin,
  verifyCsrfAndJson,
  getClientIp,
  logSecurityEvent,
  safeErrorResponse,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const syncSchema = z
  .object({
    onlyMissing: z.boolean().optional(),
  })
  .optional();

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `yt-sync:${authResult.user.uid}`,
      limit: 10,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', {
        endpoint: '/api/youtube/sync',
        uid: authResult.user.uid,
        ip,
      });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const { apiKey } = await getYouTubeApiKey(true);
    if (!apiKey) {
      return NextResponse.json(
        {
          ok: false,
          configured: false,
          error: 'Add and save a YouTube Data API v3 key in Settings -> YouTube first.',
        },
        { status: 400 }
      );
    }

    const rawBody = await req.json().catch(() => ({}));
    const parsed = syncSchema.safeParse(rawBody);
    const onlyMissing = Boolean(parsed.success && parsed.data?.onlyMissing);

    const allItems = await getAllGalleryItems(true);
    const ytTargets: Array<{ itemId: string; videoId: string }> = [];

    for (const item of allItems) {
      const vid = getYouTubeVideoIdFromItem(item);
      if (!vid) continue;
      if (
        onlyMissing &&
        item.ytMetaSource === 'youtube-api-v3' &&
        item.viewsEstimate &&
        item.publishedTime
      ) {
        continue;
      }
      ytTargets.push({ itemId: item.id, videoId: vid });
    }

    const uniqueVideoIds = Array.from(new Set(ytTargets.map((t) => t.videoId)));
    const detailsByVideoId = new Map<string, Awaited<ReturnType<typeof fetchYouTubeVideoDetailsBatch>>[string]>();

    for (let i = 0; i < uniqueVideoIds.length; i += 50) {
      const chunk = uniqueVideoIds.slice(i, i + 50);
      const batchDetails = await fetchYouTubeVideoDetailsBatch(chunk);
      for (const [vid, detail] of Object.entries(batchDetails)) {
        if (detail && detail.source === 'youtube-api-v3') {
          detailsByVideoId.set(vid, detail);
        }
      }
    }

    const patchesById = new Map<string, YouTubeGalleryMetadataPatch>();
    const nowIso = new Date().toISOString();

    for (const { itemId, videoId } of ytTargets) {
      const det = detailsByVideoId.get(videoId);
      if (!det) continue;
      patchesById.set(itemId, {
        title: det.title,
        creator: det.creator,
        viewsEstimate: det.views,
        publishedTime: det.publishedTime || det.publishedAt,
        ytMetaSource: 'youtube-api-v3',
        ytMetaUpdatedAt: nowIso,
      });
    }

    const { updatedCount } = await updateGalleryYouTubeMetadataBatch(patchesById);

    logSecurityEvent('youtube_library_synced', {
      uid: authResult.user.uid,
      ip,
      totalItems: allItems.length,
      totalYouTubeItems: ytTargets.length,
      uniqueVideoIds: uniqueVideoIds.length,
      syncedVideos: detailsByVideoId.size,
      updatedCount,
    });

    return NextResponse.json({
      ok: true,
      configured: true,
      totalItems: allItems.length,
      totalYouTubeItems: ytTargets.length,
      uniqueVideoIds: uniqueVideoIds.length,
      syncedCount: detailsByVideoId.size,
      updatedCount,
      skippedNonYouTube: Math.max(0, allItems.length - ytTargets.length),
    });
  } catch (error: unknown) {
    return safeErrorResponse(error, 'Failed to sync YouTube metadata');
  }
}
