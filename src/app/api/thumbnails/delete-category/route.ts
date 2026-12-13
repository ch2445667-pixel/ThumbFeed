import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { removeCategorySafely } from '@/lib/categoriesService';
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

const deleteCategorySchema = z.object({
  category: z.string().trim().min(1).max(60),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `delete-category:${authResult.user.uid}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/thumbnails/delete-category', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = deleteCategorySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'A valid category name is required' }, { status: 400 });
    }
    const name = parsed.data.category;

    const result = await removeCategorySafely(name, { deleteOrphanedThumbnails: true });

    logSecurityEvent('category_deleted', {
      uid: authResult.user.uid,
      category: name,
      removed: result.removedThumbnails,
      strippedFrom: result.strippedThumbnails,
      ip,
    });

    return NextResponse.json({
      success: true,
      category: name,
      removed: result.removedThumbnails,
      strippedFrom: result.strippedThumbnails,
      message:
        result.removedThumbnails > 0
          ? `Removed ${result.removedThumbnails} thumbnail${result.removedThumbnails === 1 ? '' : 's'} and stripped "${name}" from ${result.strippedThumbnails}.`
          : `Stripped "${name}" from ${result.strippedThumbnails} thumbnail${result.strippedThumbnails === 1 ? '' : 's'}.`,
    });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to delete category');
  }
}