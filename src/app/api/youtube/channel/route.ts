import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { extractYouTubeChannelOrVideo } from '@/lib/extractorsService';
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

const channelExtractSchema = z.object({
  channelUrl: z.string().trim().min(2).max(500),
  limit: z.union([z.number(), z.string()]).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `yt-channel:${authResult.user.uid}`,
      limit: 15,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/youtube/channel', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = channelExtractSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Channel URL or handle is required' }, { status: 400 });
    }

    const rawLimit = Number(parsed.data.limit ?? 60);
    const result = await extractYouTubeChannelOrVideo(parsed.data.channelUrl, rawLimit);
    if (!result.success) {
      return NextResponse.json({ success: false, error: result.error }, { status: result.status });
    }

    return NextResponse.json(result);
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to extract channel videos');
  }
}
