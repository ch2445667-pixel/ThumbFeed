import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getUserBoards } from '@/lib/boardsService';
import { getGalleryItemsByIds } from '@/lib/galleryService';
import {
  requireUser,
  verifyCsrfAndJson,
  getClientIp,
  logSecurityEvent,
  safeErrorResponse,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const requestSchema = z.object({
  boardId: z.string().trim().max(128).optional(),
  thumbnailIds: z.array(z.string().trim().min(1).max(160)).max(2000).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const uid = authResult.user.uid;
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `boards-items:${uid}`,
      limit: 180,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/boards/items', uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    const parsed = requestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid board items request' }, { status: 400 });
    }

    let targetIds = parsed.data.thumbnailIds || [];

    if (parsed.data.boardId) {
      const boards = await getUserBoards(uid, authResult.user.email);
      const board = boards.find((b) => b.id === parsed.data.boardId);
      if (board && Array.isArray(board.thumbnailIds)) {
        if (targetIds.length === 0) {
          targetIds = board.thumbnailIds;
        } else {
          const merged = new Set<string>(targetIds);
          for (const id of board.thumbnailIds) merged.add(id);
          targetIds = Array.from(merged).slice(0, 2000);
        }
      } else if (targetIds.length === 0) {
        return NextResponse.json({ items: [], total: 0 });
      }
    }

    if (targetIds.length === 0) {
      return NextResponse.json({ items: [], total: 0 });
    }

    const items = await getGalleryItemsByIds(targetIds, { projected: true });
    return NextResponse.json(
      { items, total: items.length },
      {
        headers: {
          'Cache-Control': 'private, no-store',
        },
      }
    );
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to load board items');
  }
}
