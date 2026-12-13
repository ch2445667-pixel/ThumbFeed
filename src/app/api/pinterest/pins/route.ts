import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import {
  getPinterestUserRecord,
  getUserSessionCache,
} from '@/lib/pinterestStore';
import { attachPinProxyUrls, mergeAndDedupePins } from '@/lib/pinterestClient';
import { getSyncIntervalMs, PinterestBoard, PinterestPin } from '@/lib/pinterestTypes';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const uid = authResult.user.uid;
    const record = await getPinterestUserRecord(uid);
    if (!record.token?.accessToken) {
      return NextResponse.json(
        { error: 'Pinterest account is not connected.', code: 'not_connected' },
        { status: 401 }
      );
    }

    const sp = req.nextUrl.searchParams;
    const boardId = (sp.get('boardId') || 'all').trim();
    const query = (sp.get('q') || '').trim().toLowerCase();

    const selectedBoardIds = record.preferences.selectedBoardIds;
    const session = getUserSessionCache(uid);

    const selectedBoards: PinterestBoard[] = selectedBoardIds.map((id) => {
      const fromSession = session.boards.find((b) => b.id === id);
      const fromSnap = record.preferences.boardSnapshots?.[id];
      const sessionPinsCount = session.pinsByBoardId.get(id)?.length;
      if (fromSession) {
        return {
          ...fromSession,
          isSelected: true,
          pinCount:
            typeof sessionPinsCount === 'number' && sessionPinsCount > 0
              ? Math.max(fromSession.pinCount, sessionPinsCount)
              : fromSession.pinCount,
        };
      }
      return {
        id,
        name: fromSnap?.name || 'Pinterest Board',
        pinCount: sessionPinsCount ?? fromSnap?.syncedPinCount ?? fromSnap?.pinCount ?? 0,
        boardPinsModifiedAt: fromSnap?.boardPinsModifiedAt ?? null,
        isSelected: true,
      };
    });

    const intervalMs = getSyncIntervalMs(record.preferences.syncInterval);
    const staleBoardIds: string[] = [];
    const now = Date.now();

    for (const id of selectedBoardIds) {
      const cachedAt = session.boardFetchedAt.get(id) || 0;
      const hasPins = session.pinsByBoardId.has(id);
      if (!hasPins) {
        staleBoardIds.push(id);
      } else if (
        record.preferences.autoSyncEnabled &&
        intervalMs !== null &&
        now - cachedAt >= intervalMs
      ) {
        staleBoardIds.push(id);
      }
    }

    const allBoardLists = selectedBoardIds.map((id) => session.pinsByBoardId.get(id) || []);
    const allSelectedPins = mergeAndDedupePins(allBoardLists);
    const totalAllPins = allSelectedPins.length;

    let pins: PinterestPin[] =
      boardId && boardId !== 'all'
        ? selectedBoardIds.includes(boardId)
          ? mergeAndDedupePins([session.pinsByBoardId.get(boardId) || []])
          : []
        : allSelectedPins;

    if (query) {
      pins = pins.filter((pin) => {
        const title = (pin.title || '').toLowerCase();
        const desc = (pin.description || '').toLowerCase();
        const boardsText = (pin.boardNames || []).join(' ').toLowerCase();
        return title.includes(query) || desc.includes(query) || boardsText.includes(query);
      });
    }

    const enrichedPins = await attachPinProxyUrls(pins);

    return NextResponse.json({
      pins: enrichedPins,
      totalCount: enrichedPins.length,
      totalAllPins,
      selectedBoards,
      needsSync: selectedBoardIds.length > 0 && staleBoardIds.length > 0,
      staleBoardIds,
      preferences: record.preferences,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
