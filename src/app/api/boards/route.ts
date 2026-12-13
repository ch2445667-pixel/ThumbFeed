import { NextRequest, NextResponse } from 'next/server';
import { getUserBoards, saveUserBoards } from '@/lib/boardsService';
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

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const uid = authResult.user.uid;
    const rl = await checkRateLimit({
      key: `boards-get:${uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const boards = await getUserBoards(uid, authResult.user.email);
    return NextResponse.json(boards);
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to load boards');
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const uid = authResult.user.uid;
    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `boards-post:${uid}`,
      limit: 60,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/boards', uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const body = await req.json().catch(() => null);
    const rawBoards = Array.isArray(body)
      ? body
      : Array.isArray((body as { boards?: unknown } | null)?.boards)
        ? (body as { boards: unknown[] }).boards
        : null;

    if (!rawBoards) {
      return NextResponse.json({ success: false, error: 'Boards array is required' }, { status: 400 });
    }

    const boards = await saveUserBoards(uid, rawBoards);
    return NextResponse.json({ success: true, count: boards.length });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to save boards');
  }
}
