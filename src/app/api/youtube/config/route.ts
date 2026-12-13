import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  clearYouTubeApiKey,
  getPublicYouTubeConfigStatus,
  saveYouTubeApiKey,
  testYouTubeApiKey,
} from '@/lib/youtubeConfig';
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

const saveKeySchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(20, 'YouTube API v3 key is too short')
    .max(128, 'YouTube API v3 key is too long')
    .regex(/^[A-Za-z0-9_-]+$/, 'YouTube API key contains invalid characters'),
  verifyBeforeSave: z.boolean().optional().default(true),
});

export async function GET(req: NextRequest) {
  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const status = await getPublicYouTubeConfigStatus();
    return NextResponse.json(status);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load YouTube configuration');
  }
}

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  const ip = getClientIp(req);
  const rl = await checkRateLimit({
    key: `yt-config-save:${authResult.user.uid}`,
    limit: 20,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.allowed) {
    logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/youtube/config', uid: authResult.user.uid, ip });
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  try {
    const body = await req.json().catch(() => null);
    const parsed = saveKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid YouTube API key payload' },
        { status: 400 }
      );
    }

    let verifiedAt: string | undefined;
    if (parsed.data.verifyBeforeSave) {
      const check = await testYouTubeApiKey(parsed.data.apiKey);
      if (!check.ok) {
        return NextResponse.json({ error: check.message }, { status: 400 });
      }
      verifiedAt = new Date().toISOString();
    }

    await saveYouTubeApiKey({
      apiKey: parsed.data.apiKey,
      updatedBy: authResult.user.email,
      verifiedAt,
    });

    logSecurityEvent('youtube_config_updated', {
      uid: authResult.user.uid,
      ip,
      verified: Boolean(verifiedAt),
    });

    const status = await getPublicYouTubeConfigStatus(true);
    return NextResponse.json(status);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to save YouTube configuration');
  }
}

export async function DELETE(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req, { requireJson: false });
  if (csrfError) return csrfError;

  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  const ip = getClientIp(req);
  const rl = await checkRateLimit({
    key: `yt-config-del:${authResult.user.uid}`,
    limit: 20,
    windowMs: 15 * 60 * 1000,
  });
  if (!rl.allowed) {
    logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/youtube/config', uid: authResult.user.uid, ip });
    return rateLimitResponse(rl.retryAfterSeconds);
  }

  try {
    await clearYouTubeApiKey();
    logSecurityEvent('youtube_config_cleared', {
      uid: authResult.user.uid,
      ip,
    });
    const status = await getPublicYouTubeConfigStatus(true);
    return NextResponse.json(status);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to clear YouTube configuration');
  }
}
