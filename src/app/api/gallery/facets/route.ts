import { NextRequest, NextResponse } from 'next/server';
import { getGalleryFacetsSnapshot } from '../../../../lib/galleryService';
import { getClientIp, safeErrorResponse } from '../../../../lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '../../../../lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `gallery-facets:${ip}`,
      limit: 160,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const { facets, etag } = await getGalleryFacetsSnapshot();
    const facetsEtag = etag.replace('tf-cat-', 'tf-facets-');
    const headers = new Headers({
      ETag: facetsEtag,
      'Cache-Control': 'public, max-age=30, stale-while-revalidate=120',
      Vary: 'Accept-Encoding',
    });

    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === facetsEtag) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(facets, { headers });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to load gallery facets');
  }
}
