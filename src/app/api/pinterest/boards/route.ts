import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  clearSelectedBoardPinsFromCache,
  getPinterestUserRecord,
  updatePinterestUserPreferences,
} from '@/lib/pinterestStore';
import { fetchAllPinterestBoards } from '@/lib/pinterestClient';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

const saveSelectedBoardsSchema = z.object({
  selectedBoardIds: z.array(z.string().trim().min(1).max(128)).max(250),
});

export async function GET(req: NextRequest) {
  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const forceRefresh = req.nextUrl.searchParams.get('refresh') === '1';
    const record = await getPinterestUserRecord(authResult.user.uid);
    if (!record.token?.accessToken) {
      return NextResponse.json(
        { error: 'Pinterest account is not connected.', code: 'not_connected' },
        { status: 401 }
      );
    }

    const selectedSet = new Set(record.preferences.selectedBoardIds);
    const { boards, rateLimit } = await fetchAllPinterestBoards(authResult.user.uid, {
      forceRefresh,
    });

    const enrichedBoards = boards.map((board) => ({
      ...board,
      isSelected: selectedSet.has(board.id),
    }));

    return NextResponse.json({
      boards: enrichedBoards,
      selectedBoardIds: record.preferences.selectedBoardIds,
      rateLimit,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = saveSelectedBoardsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid board selection payload' },
        { status: 400 }
      );
    }

    const previous = await getPinterestUserRecord(authResult.user.uid);
    const nextIds = Array.from(new Set(parsed.data.selectedBoardIds));
    const nextSet = new Set(nextIds);

    // Clear pins from session cache for any boards that were deselected
    for (const oldId of previous.preferences.selectedBoardIds) {
      if (!nextSet.has(oldId)) {
        clearSelectedBoardPinsFromCache(authResult.user.uid, oldId);
      }
    }

    const nextSnapshots = { ...(previous.preferences.boardSnapshots || {}) };
    for (const key of Object.keys(nextSnapshots)) {
      if (!nextSet.has(key)) {
        delete nextSnapshots[key];
      }
    }

    const updated = await updatePinterestUserPreferences(authResult.user.uid, {
      selectedBoardIds: nextIds,
      boardSnapshots: nextSnapshots,
    });

    return NextResponse.json({
      selectedBoardIds: updated.preferences.selectedBoardIds,
      preferences: updated.preferences,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
