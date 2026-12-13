import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  clearSelectedBoardPinsFromCache,
  getPinterestUserRecord,
  getUserSessionCache,
  updatePinterestUserPreferences,
} from '@/lib/pinterestStore';
import {
  attachPinProxyUrls,
  fetchAllPinterestBoards,
  fetchPinterestBoardPinsPage,
  mergeAndDedupePins,
} from '@/lib/pinterestClient';
import {
  getSyncIntervalMs,
  PinterestBoard,
  PinterestBoardSnapshotMeta,
  PinterestPin,
} from '@/lib/pinterestTypes';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

const syncRequestSchema = z.discriminatedUnion('mode', [
  z.object({
    mode: z.literal('plan'),
    force: z.boolean().optional(),
    boardIds: z.array(z.string().trim().min(1).max(128)).max(250).optional(),
  }),
  z.object({
    mode: z.literal('step'),
    boardId: z.string().trim().min(1).max(128),
    boardName: z.string().trim().max(200).optional(),
    bookmark: z.string().trim().nullable().optional(),
    pageNumber: z.number().int().min(1).max(200),
  }),
  z.object({
    mode: z.literal('complete'),
    syncedBoardIds: z.array(z.string().trim().min(1).max(128)).max(250),
    partialError: z.string().trim().max(500).nullable().optional(),
  }),
]);

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = syncRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid sync payload' },
        { status: 400 }
      );
    }

    const uid = authResult.user.uid;
    const record = await getPinterestUserRecord(uid);
    if (!record.token?.accessToken) {
      return NextResponse.json(
        { error: 'Pinterest account is not connected.', code: 'not_connected' },
        { status: 401 }
      );
    }

    const payload = parsed.data;
    const session = getUserSessionCache(uid);

    if (payload.mode === 'plan') {
      const selectedIds = payload.boardIds?.length
        ? Array.from(new Set(payload.boardIds))
        : record.preferences.selectedBoardIds;

      if (selectedIds.length === 0) {
        return NextResponse.json({
          boardsToSync: [],
          skippedBoardIds: [],
          selectedBoards: [],
          inaccessibleBoardIds: [],
          syncNeeded: false,
        });
      }

      const { boards, rateLimit } = await fetchAllPinterestBoards(uid, {
        forceRefresh: Boolean(payload.force) || session.boards.length === 0,
      });

      const boardMap = new Map<string, PinterestBoard>(boards.map((b) => [b.id, b]));
      const selectedBoards: PinterestBoard[] = [];
      const boardsToSync: PinterestBoard[] = [];
      const skippedBoardIds: string[] = [];
      const inaccessibleBoardIds: string[] = [];

      const intervalMs = getSyncIntervalMs(record.preferences.syncInterval);
      const now = Date.now();
      const snapshots = record.preferences.boardSnapshots || {};

      for (const boardId of selectedIds) {
        const board = boardMap.get(boardId);
        if (!board) {
          inaccessibleBoardIds.push(boardId);
          clearSelectedBoardPinsFromCache(uid, boardId);
          continue;
        }
        selectedBoards.push({ ...board, isSelected: true });

        const cachedPins = session.pinsByBoardId.get(boardId);
        const cachedAt = session.boardFetchedAt.get(boardId) || 0;
        const hasSessionPins = Array.isArray(cachedPins);
        const snap = snapshots[boardId];

        if (payload.force || !hasSessionPins) {
          boardsToSync.push(board);
          continue;
        }

        // In-session auto-sync check: respect interval & board_pins_modified_at
        const ageMs = now - cachedAt;
        const intervalDue = intervalMs !== null && ageMs >= intervalMs;
        const boardModifiedChanged = Boolean(
          snap &&
            board.boardPinsModifiedAt &&
            snap.boardPinsModifiedAt &&
            board.boardPinsModifiedAt !== snap.boardPinsModifiedAt
        );
        const countChanged = Boolean(snap && snap.pinCount !== undefined && snap.pinCount !== board.pinCount);

        if (intervalDue || boardModifiedChanged || countChanged) {
          // If interval elapsed and board_pins_modified_at + count BOTH explicitly match the snapshot,
          // note Pinterest may still have metadata edits without count changes; when board_pins_modified_at
          // is available and strictly unchanged, skip wasteful full re-pagination.
          if (
            !boardModifiedChanged &&
            !countChanged &&
            snap?.boardPinsModifiedAt &&
            board.boardPinsModifiedAt &&
            snap.boardPinsModifiedAt === board.boardPinsModifiedAt &&
            hasSessionPins
          ) {
            skippedBoardIds.push(boardId);
          } else {
            boardsToSync.push(board);
          }
        } else {
          skippedBoardIds.push(boardId);
        }
      }

      if (boardsToSync.length > 0) {
        await updatePinterestUserPreferences(uid, {
          syncStatus: 'syncing',
          lastSyncError: null,
          lastAutoCheckAt: new Date().toISOString(),
        });
      }

      return NextResponse.json({
        boardsToSync,
        skippedBoardIds,
        selectedBoards,
        inaccessibleBoardIds,
        syncNeeded: boardsToSync.length > 0,
        rateLimit,
      });
    }

    if (payload.mode === 'step') {
      const boardObj = session.boards.find((b) => b.id === payload.boardId);
      const boardName = payload.boardName || boardObj?.name || 'Pinterest Board';

      const pageResult = await fetchPinterestBoardPinsPage({
        uid,
        boardId: payload.boardId,
        boardName,
        bookmark: payload.bookmark || null,
        pageSize: 250,
      });

      const existingPins: PinterestPin[] =
        payload.pageNumber === 1 ? [] : session.pinsByBoardId.get(payload.boardId) || [];
      const mergedBoardPins = mergeAndDedupePins([existingPins, pageResult.pins]);

      session.pinsByBoardId.set(payload.boardId, mergedBoardPins);
      session.boardFetchedAt.set(payload.boardId, Date.now());

      const enrichedPins = await attachPinProxyUrls(pageResult.pins);

      return NextResponse.json({
        boardId: payload.boardId,
        boardName,
        pageNumber: payload.pageNumber,
        pins: enrichedPins,
        nextBookmark: pageResult.nextBookmark,
        hasMore: pageResult.hasMore,
        totalForBoard: mergedBoardPins.length,
        rateLimit: pageResult.rateLimit,
      });
    }

    // payload.mode === 'complete'
    const nowIso = new Date().toISOString();
    const snapshots: Record<string, PinterestBoardSnapshotMeta> = {
      ...(record.preferences.boardSnapshots || {}),
    };

    for (const boardId of payload.syncedBoardIds) {
      const boardObj = session.boards.find((b) => b.id === boardId);
      const pins = session.pinsByBoardId.get(boardId) || [];
      snapshots[boardId] = {
        boardId,
        name: boardObj?.name || snapshots[boardId]?.name || 'Pinterest Board',
        pinCount: boardObj?.pinCount ?? pins.length,
        boardPinsModifiedAt: boardObj?.boardPinsModifiedAt ?? null,
        lastSyncedAt: nowIso,
        syncedPinCount: pins.length,
      };
    }

    const allSelectedLists = record.preferences.selectedBoardIds.map(
      (id) => session.pinsByBoardId.get(id) || []
    );
    const totalUniquePins = mergeAndDedupePins(allSelectedLists).length;

    const updated = await updatePinterestUserPreferences(uid, {
      lastSyncAt: nowIso,
      lastAutoCheckAt: nowIso,
      syncStatus: payload.partialError ? 'partial' : 'idle',
      lastSyncError: payload.partialError || null,
      boardSnapshots: snapshots,
    });

    const selectedBoards: PinterestBoard[] = updated.preferences.selectedBoardIds.map((id) => {
      const fromSession = session.boards.find((b) => b.id === id);
      const snap = snapshots[id];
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
        name: snap?.name || 'Pinterest Board',
        pinCount: sessionPinsCount ?? snap?.syncedPinCount ?? snap?.pinCount ?? 0,
        boardPinsModifiedAt: snap?.boardPinsModifiedAt ?? null,
        isSelected: true,
      };
    });

    return NextResponse.json({
      preferences: updated.preferences,
      selectedBoards,
      totalUniquePins,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
