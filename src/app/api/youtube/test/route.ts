import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { testYouTubeApiKey } from '@/lib/youtubeConfig';
import {
  getClientIp,
  logSecurityEvent,
  requireAdmin,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const testKeySchema = z
  .object({
    apiKey: z.string().trim().max(128).optional(),
  })
  .optional();

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  const ip = getClientIp(req);
  const rl = await checkRateLimit({
    key: `yt-test:${authResult.user.uid}`,
    limit: 20,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.allowed) {
    logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/youtube/test', uid: authResult.user.uid, ip });
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  try {
    const rawBody = await req.json().catch(() => ({}));
    const parsed = testKeySchema.safeParse(rawBody);
    const candidate = parsed.success ? parsed.data?.apiKey : undefined;
    const result = await testYouTubeApiKey(candidate);
    return NextResponse.json(result, { status: result.ok ? 200 : 400 });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to verify YouTube API v3 key');
  }
}
