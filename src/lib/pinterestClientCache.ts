'use client';

import type {
  PinterestBoard,
  PinterestPin,
  PinterestPublicConfigResponse,
  PinterestSyncInterval,
} from './pinterestTypes';
import { getSyncIntervalMs } from './pinterestTypes';

const DB_NAME = 'thumbfeed_pinterest_client_cache_v1';
const DB_VERSION = 1;
const STORE_NAME = 'user_pinterest_state';
const MAX_CLIENT_CACHE_AGE_MS = 24 * 60 * 60 * 1000;

export interface PinterestCachedPinSnapshot {
  uid: string;
  config: PinterestPublicConfigResponse | null;
  selectedBoards: PinterestBoard[];
  pins: PinterestPin[];
  syncedBoardIds: string[];
  lastSyncAt: string | null;
  cachedAt: number;
}

export function buildSelectedBoardIdsKey(boardIds: string[]): string {
  return [...new Set(boardIds.filter(Boolean))].sort().join(',');
}

/**
 * Determines which boards still need a live Pinterest API fetch when the server's
 * volatile memory cache restarted, using the user's browser IndexedDB snapshot
 * and their configured sync interval (24h default).
 */
export function resolveStaleBoardsWithClientCache(params: {
  selectedBoardIds: string[];
  serverStaleBoardIds: string[];
  cachedSnapshot: PinterestCachedPinSnapshot | null;
  autoSyncEnabled: boolean;
  syncInterval: PinterestSyncInterval;
  lastSyncAt?: string | null;
  now?: number;
}): {
  canUseClientPins: boolean;
  boardsNeedingSync: string[];
} {
  const {
    selectedBoardIds,
    serverStaleBoardIds,
    cachedSnapshot,
    autoSyncEnabled,
    syncInterval,
    lastSyncAt,
    now = Date.now(),
  } = params;

  if (selectedBoardIds.length === 0) {
    return { canUseClientPins: false, boardsNeedingSync: [] };
  }

  if (!cachedSnapshot || cachedSnapshot.pins.length === 0) {
    return { canUseClientPins: false, boardsNeedingSync: serverStaleBoardIds };
  }

  const cachedBoardsSet = new Set(cachedSnapshot.syncedBoardIds || []);
  const pinPresentForBoard = new Set<string>();
  for (const pin of cachedSnapshot.pins) {
    for (const bId of pin.boardIds || [pin.boardId]) {
      if (bId) pinPresentForBoard.add(bId);
    }
  }

  // Only treat cached pins as covering a board if it was explicitly synced in this snapshot
  // OR its board pins are present and it was listed in selectedBoards
  const coveredBoards = new Set<string>([
    ...cachedBoardsSet,
    ...pinPresentForBoard,
  ]);

  const missingBoards = selectedBoardIds.filter((id) => !coveredBoards.has(id));

  const effectiveLastSyncIso = lastSyncAt || cachedSnapshot.lastSyncAt;
  const parsedLastSync = effectiveLastSyncIso ? Date.parse(effectiveLastSyncIso) : Number.NaN;
  const referenceTs = Number.isFinite(parsedLastSync) ? parsedLastSync : cachedSnapshot.cachedAt;
  const ageMs = Math.max(0, now - referenceTs);

  const intervalMs = getSyncIntervalMs(syncInterval);
  const clientCacheExpired =
    ageMs > MAX_CLIENT_CACHE_AGE_MS ||
    (autoSyncEnabled && intervalMs !== null && ageMs >= intervalMs);

  if (missingBoards.length === 0 && !clientCacheExpired) {
    return {
      canUseClientPins: true,
      boardsNeedingSync: [],
    };
  }

  if (missingBoards.length > 0 && !clientCacheExpired) {
    return {
      canUseClientPins: true,
      boardsNeedingSync: missingBoards,
    };
  }

  // Interval elapsed (or expired): still keep showing cached pins seamlessly while syncing!
  return {
    canUseClientPins: true,
    boardsNeedingSync:
      serverStaleBoardIds.length > 0 ? serverStaleBoardIds : selectedBoardIds,
  };
}

function getCacheKey(uid: string): string {
  return `pinterest:v1:${uid}`;
}

function openPinterestCacheDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'uid' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readPinterestClientCache(
  uid: string
): Promise<PinterestCachedPinSnapshot | null> {
  if (!uid) return null;
  const db = await openPinterestCacheDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(getCacheKey(uid));
      req.onsuccess = () => {
        const record = req.result as
          | (PinterestCachedPinSnapshot & { uid: string })
          | undefined;
        db.close();
        if (!record) {
          resolve(null);
          return;
        }
        // Strictly drop expired client cache (>24h hard ceiling)
        if (Date.now() - (record.cachedAt || 0) > MAX_CLIENT_CACHE_AGE_MS) {
          void clearPinterestClientCache(uid);
          resolve(null);
          return;
        }
        resolve({
          ...record,
          uid,
        });
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writePinterestClientCache(
  snapshot: PinterestCachedPinSnapshot
): Promise<void> {
  if (!snapshot.uid) return;
  const db = await openPinterestCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        ...snapshot,
        uid: getCacheKey(snapshot.uid),
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

export async function clearPinterestClientCache(uid?: string): Promise<void> {
  const db = await openPinterestCacheDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      if (uid) {
        store.delete(getCacheKey(uid));
      } else {
        store.clear();
      }
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}
