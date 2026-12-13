import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getGalleryItemById, queryGalleryPage } from '../../../lib/galleryService';
import { type ColorFamily } from '../../../lib/colorFamilies';
import { getClientIp, safeErrorResponse } from '../../../lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '../../../lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const DEFAULT_PAGE_SIZE = 36;
const MAX_PAGE_SIZE = 100;

const galleryQuerySchema = z.object({
  id: z.string().trim().max(160).optional(),
  search: z.string().max(200).optional().default(''),
  niche: z.string().max(80).optional().default('All'),
  styles: z.string().max(500).optional().default(''),
  colors: z.string().max(300).optional().default(''),
  sort: z.enum(['latest', 'popular', 'random']).optional().default('random'),
  seed: z.coerce.number().int().min(1).max(2_147_483_647).optional().default(882391),
  page: z.coerce.number().int().min(0).max(1000).optional().default(0),
  cursor: z.coerce.number().int().min(0).max(500_000).optional(),
  pageSize: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).optional().default(DEFAULT_PAGE_SIZE),
});

export async function GET(req: NextRequest) {
  try {
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `gallery-get:${ip}`,
      limit: 160,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const url = new URL(req.url);
    const parsed = galleryQuerySchema.safeParse({
      id: url.searchParams.get('id') ?? undefined,
      search: url.searchParams.get('search') ?? undefined,
      niche: url.searchParams.get('niche') ?? undefined,
      styles: url.searchParams.get('styles') ?? undefined,
      colors: url.searchParams.get('colors') ?? undefined,
      sort: url.searchParams.get('sort') ?? undefined,
      seed: url.searchParams.get('seed') ?? undefined,
      page: url.searchParams.get('page') ?? undefined,
      cursor: url.searchParams.get('cursor') ?? undefined,
      pageSize: url.searchParams.get('pageSize') ?? undefined,
    });

    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid gallery query parameters' }, { status: 400 });
    }

    if (parsed.data.id) {
      const item = await getGalleryItemById(parsed.data.id);
      return NextResponse.json(
        {
          items: item ? [item] : [],
          total: item ? 1 : 0,
          page: 0,
          pageSize: 1,
          nextCursor: null,
        },
        {
          headers: {
            'Cache-Control': 'public, max-age=15, stale-while-revalidate=60',
          },
        }
      );
    }

    const search = parsed.data.search.trim();
    const niche = parsed.data.niche.trim() || 'All';
    const styles = parsed.data.styles
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
    const colors = parsed.data.colors
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20) as ColorFamily[];
    const { sort, seed, page, cursor, pageSize } = parsed.data;

    const result = await queryGalleryPage({
      search,
      niche,
      styles,
      colors,
      sort,
      seed,
      page,
      cursor,
      pageSize,
    });

    const headers = new Headers({
      ETag: result.etag,
      'Cache-Control': 'public, max-age=15, stale-while-revalidate=60',
      Vary: 'Accept-Encoding',
    });

    const ifNoneMatch = req.headers.get('if-none-match');
    if (ifNoneMatch && ifNoneMatch === result.etag) {
      return new NextResponse(null, { status: 304, headers });
    }

    return NextResponse.json(
      {
        items: result.items,
        total: result.total,
        page: result.page,
        pageSize: result.pageSize,
        nextCursor: result.nextCursor,
      },
      { headers }
    );
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to load gallery items');
  }
}
