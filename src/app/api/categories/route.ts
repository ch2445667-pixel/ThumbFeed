import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  DEFAULT_CATEGORIES,
  getCategoriesCached,
  saveCategoriesList,
} from '@/lib/categoriesService';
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

const categoriesPayloadSchema = z.union([
  z.array(z.string().trim().min(1).max(60)).max(120),
  z.object({ categories: z.array(z.string().trim().min(1).max(60)).max(120) }),
]);

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `categories-get:${ip}`,
      limit: 160,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { categories, etag } = await getCategoriesCached();
    const headers = new Headers({
      ETag: etag,
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=120',
      Vary: 'Accept-Encoding',
    });

    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === etag) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(categories, { headers });
  } catch {
    return NextResponse.json(DEFAULT_CATEGORIES);
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `categories-post:${authResult.user.uid}`,
      limit: 30,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/categories', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = categoriesPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'Categories array is required' }, { status: 400 });
    }

    const raw = Array.isArray(parsed.data) ? parsed.data : parsed.data.categories;
    const categories = await saveCategoriesList(raw);

    logSecurityEvent('categories_updated', {
      uid: authResult.user.uid,
      count: categories.length,
      ip,
    });

    return NextResponse.json({ success: true, count: categories.length });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to save categories');
  }
}
