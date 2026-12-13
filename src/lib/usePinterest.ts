'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAuth } from './authContext';
import {
  clearPinterestClientCache,
  PinterestCachedPinSnapshot,
  readPinterestClientCache,
  resolveStaleBoardsWithClientCache,
  writePinterestClientCache,
} from './pinterestClientCache';
import {
  PinterestApiEnvironment,
  PinterestBoard,
  PinterestErrorCode,
  PinterestGalleryLayout,
  PinterestPin,
  PinterestPublicConfigResponse,
  PinterestSyncInterval,
} from './pinterestTypes';

export interface PinterestSyncProgress {
  active: boolean;
  currentBoardId?: string;
  currentBoardName?: string;
  currentBoardIndex: number;
  totalBoards: number;
  loadedForCurrentBoard: number;
  estimatedForCurrentBoard: number;
  totalLoadedPins: number;
}

export interface PinterestClientError {
  message: string;
  code: PinterestErrorCode;
  retryAfterSeconds?: number;
}

const BOARD_SYNC_CONCURRENCY = 2;

function mergePinsClient(existing: PinterestPin[], incoming: PinterestPin[]): PinterestPin[] {
  const byId = new Map<string, PinterestPin>();
  for (const pin of existing) {
    byId.set(pin.id, pin);
  }
  for (const pin of incoming) {
    const prev = byId.get(pin.id);
    if (!prev) {
      byId.set(pin.id, pin);
    } else {
      byId.set(pin.id, {
        ...prev,
        boardIds: Array.from(new Set([...prev.boardIds, ...pin.boardIds])),
        boardNames: Array.from(new Set([...prev.boardNames, ...pin.boardNames])),
        title: prev.title || pin.title,
        description: prev.description || pin.description,
      });
    }
  }
  return Array.from(byId.values());
}

export function usePinterest(isPinterestActive: boolean) {
  const { user, getIdToken, loading: authLoading } = useAuth();

  const [config, setConfig] = useState<PinterestPublicConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(false);

  const [selectedBoards, setSelectedBoards] = useState<PinterestBoard[]>([]);
  const [allPins, setAllPins] = useState<PinterestPin[]>([]);
  const [activeBoardId, setActiveBoardId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [layout, setLayout] = useState<PinterestGalleryLayout>('masonry');
  const [columns, setColumns] = useState<number>(4);

  const [errorState, setErrorState] = useState<PinterestClientError | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [isConnecting, setIsConnecting] = useState(false);
  const [connectingTimedHint, setConnectingTimedHint] = useState(false);
  const [lastOAuthUrl, setLastOAuthUrl] = useState<string | null>(null);
  const [isLoadingInitialPins, setIsLoadingInitialPins] = useState(false);
  const [syncProgress, setSyncProgress] = useState<PinterestSyncProgress>({
    active: false,
    currentBoardIndex: 0,
    totalBoards: 0,
    loadedForCurrentBoard: 0,
    estimatedForCurrentBoard: 0,
    totalLoadedPins: 0,
  });

  const syncInFlightRef = useRef(false);
  const syncCancelledRef = useRef(false);
  const lastAutoSyncAttemptRef = useRef<number>(0);
  const hasWarmedServerPinsRef = useRef(false);
  const hasLiveServerPinsRef = useRef(false);
  const activeUidRef = useRef<string | null>(null);

  const clientCacheSnapshotRef = useRef<PinterestCachedPinSnapshot | null>(null);
  const configRef = useRef<PinterestPublicConfigResponse | null>(null);
  const selectedBoardsRef = useRef<PinterestBoard[]>([]);
  const allPinsRef = useRef<PinterestPin[]>([]);

  configRef.current = config;
  selectedBoardsRef.current = selectedBoards;
  allPinsRef.current = allPins;

  const popupRef = useRef<Window | null>(null);
  const popupPollRef = useRef<number | null>(null);
  const connectHintTimerRef = useRef<number | null>(null);

  // Restore local UI layout / zoom preferences cleanly
  useEffect(() => {
    try {
      const savedLayout = localStorage.getItem('thumbfeed_pinterest_layout');
      if (savedLayout === 'grid' || savedLayout === 'masonry') {
        setLayout(savedLayout);
      }
      const savedCols = localStorage.getItem('thumbfeed_pinterest_columns');
      if (savedCols) {
        const parsed = parseInt(savedCols, 10);
        if (parsed >= 2 && parsed <= 6) setColumns(parsed);
      }
    } catch {}
  }, []);

  const persistSnapshot = useCallback(
    (params: {
      uid: string;
      nextConfig?: PinterestPublicConfigResponse | null;
      nextBoards?: PinterestBoard[];
      nextPins?: PinterestPin[];
      lastSyncAt?: string | null;
      syncedBoardIds?: string[];
    }) => {
      const targetConfig = params.nextConfig ?? configRef.current;
      const targetBoards = params.nextBoards ?? selectedBoardsRef.current;
      const targetPins = params.nextPins ?? allPinsRef.current;
      const syncedIds =
        params.syncedBoardIds ??
        targetConfig?.preferences?.selectedBoardIds ??
        targetBoards.map((b) => b.id);

      const snapshot: PinterestCachedPinSnapshot = {
        uid: params.uid,
        config: targetConfig,
        selectedBoards: targetBoards,
        pins: targetPins,
        syncedBoardIds: syncedIds,
        lastSyncAt:
          params.lastSyncAt !== undefined
            ? params.lastSyncAt
            : targetConfig?.preferences?.lastSyncAt ?? null,
        cachedAt: Date.now(),
      };
      clientCacheSnapshotRef.current = snapshot;
      void writePinterestClientCache(snapshot);
    },
    []
  );

  const authFetch = useCallback(
    async (url: string, init?: RequestInit) => {
      const token = await getIdToken();
      if (!token) {
        throw {
          message: 'Please sign in with Google to access your Pinterest workspace.',
          code: 'not_connected' as PinterestErrorCode,
        };
      }
      const headers = new Headers(init?.headers || {});
      headers.set('Authorization', `Bearer ${token}`);
      if (init?.body && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      const res = await fetch(url, { ...init, headers, cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw {
          message: json?.error || `Request failed (${res.status})`,
          code: (json?.code || 'unknown_error') as PinterestErrorCode,
          retryAfterSeconds:
            typeof json?.retryAfterSeconds === 'number' ? json.retryAfterSeconds : undefined,
        };
      }
      return json;
    },
    [getIdToken]
  );

  const loadConfig = useCallback(async () => {
    if (!user) {
      setConfig(null);
      setSelectedBoards([]);
      setAllPins([]);
      return null;
    }
    setLoadingConfig(true);
    try {
      const data = (await authFetch('/api/pinterest/config')) as PinterestPublicConfigResponse;
      if (activeUidRef.current !== user.uid) return null;
      setConfig(data);
      if (data.preferences?.layout) setLayout(data.preferences.layout);
      if (typeof data.preferences?.columns === 'number') setColumns(data.preferences.columns);
      if (!data.connected) {
        setSelectedBoards([]);
        setAllPins([]);
        clientCacheSnapshotRef.current = null;
        void clearPinterestClientCache(user.uid);
      }
      return data;
    } catch (err: unknown) {
      const e = err as Partial<PinterestClientError>;
      setErrorState({
        message: e?.message || 'Unable to load Pinterest integration status.',
        code: e?.code || 'unknown_error',
      });
      return null;
    } finally {
      setLoadingConfig(false);
    }
  }, [user, authFetch]);

  // Hydrate immediately from per-user IndexedDB cache AND load fresh config once user signs in
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      const prevUid = activeUidRef.current;
      activeUidRef.current = null;
      syncCancelledRef.current = true;
      hasWarmedServerPinsRef.current = false;
      hasLiveServerPinsRef.current = false;
      clientCacheSnapshotRef.current = null;
      setConfig(null);
      setSelectedBoards([]);
      setAllPins([]);
      setErrorState(null);
      if (prevUid) {
        void clearPinterestClientCache(prevUid);
      }
      return;
    }

    const uidChanged = activeUidRef.current !== user.uid;
    activeUidRef.current = user.uid;
    if (uidChanged) {
      hasWarmedServerPinsRef.current = false;
      hasLiveServerPinsRef.current = false;
      clientCacheSnapshotRef.current = null;
    }

    let cancelled = false;
    void readPinterestClientCache(user.uid).then((cached) => {
      if (cancelled || activeUidRef.current !== user.uid || !cached) return;
      clientCacheSnapshotRef.current = cached;

      if (!configRef.current && cached.config) {
        setConfig(cached.config);
        if (cached.config.preferences?.layout) setLayout(cached.config.preferences.layout);
        if (typeof cached.config.preferences?.columns === 'number') {
          setColumns(cached.config.preferences.columns);
        }
      }
      if (!hasLiveServerPinsRef.current && allPinsRef.current.length === 0 && cached.pins.length > 0) {
        setAllPins(cached.pins);
      }
      if (selectedBoardsRef.current.length === 0 && cached.selectedBoards.length > 0) {
        setSelectedBoards(cached.selectedBoards);
      }
    });

    void loadConfig();
    return () => {
      cancelled = true;
    };
  }, [authLoading, user, loadConfig]);

  const runProgressiveSync = useCallback(
    async (options?: { force?: boolean; boardIds?: string[] }) => {
      if (!user || syncInFlightRef.current) return;

      syncInFlightRef.current = true;
      syncCancelledRef.current = false;
      setErrorState(null);

      const syncedBoardIds: string[] = [];
      let partialError: string | null = null;
      let loadedTotalCount = allPinsRef.current.length;

      try {
        const plan = (await authFetch('/api/pinterest/sync', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'plan',
            force: Boolean(options?.force),
            boardIds: options?.boardIds,
          }),
        })) as {
          boardsToSync: PinterestBoard[];
          skippedBoardIds: string[];
          selectedBoards: PinterestBoard[];
          inaccessibleBoardIds: string[];
          syncNeeded: boolean;
        };

        if (Array.isArray(plan.selectedBoards)) {
          setSelectedBoards(plan.selectedBoards);
        }

        if (plan.inaccessibleBoardIds?.length > 0) {
          partialError = `${plan.inaccessibleBoardIds.length} selected board(s) could not be found on Pinterest.`;
        }

        const boardsToSync = plan.boardsToSync || [];
        if (boardsToSync.length === 0) {
          return;
        }

        setSyncProgress({
          active: true,
          currentBoardId: boardsToSync[0]?.id,
          currentBoardName: boardsToSync[0]?.name,
          currentBoardIndex: 1,
          totalBoards: boardsToSync.length,
          loadedForCurrentBoard: 0,
          estimatedForCurrentBoard: boardsToSync[0]?.pinCount || 0,
          totalLoadedPins: allPinsRef.current.length,
        });

        let nextBoardCursor = 0;
        let completedBoards = 0;

        const syncSingleBoard = async (board: PinterestBoard, boardIndex: number) => {
          let bookmark: string | null = null;
          let pageNumber = 1;
          let boardLoaded = 0;
          let hasMore = true;

          while (hasMore && !syncCancelledRef.current) {
            setSyncProgress((prev) => ({
              ...prev,
              active: true,
              currentBoardId: board.id,
              currentBoardName: board.name,
              currentBoardIndex: Math.min(boardsToSync.length, Math.max(prev.currentBoardIndex, boardIndex + 1)),
              totalBoards: boardsToSync.length,
              loadedForCurrentBoard: boardLoaded,
              estimatedForCurrentBoard: board.pinCount || 0,
            }));

            const step = (await authFetch('/api/pinterest/sync', {
              method: 'POST',
              body: JSON.stringify({
                mode: 'step',
                boardId: board.id,
                boardName: board.name,
                bookmark,
                pageNumber,
              }),
            })) as {
              pins: PinterestPin[];
              nextBookmark: string | null;
              hasMore: boolean;
              totalForBoard: number;
            };

            const pagePins = step.pins || [];
            boardLoaded = step.totalForBoard ?? boardLoaded + pagePins.length;

            if (pageNumber === 1) {
              // Keep pins from other boards intact while replacing stale pins for this board cleanly
              setAllPins((prev) => {
                const withoutOnlyThisBoard = prev
                  .map((p) => {
                    if (!p.boardIds.includes(board.id)) return p;
                    const remainingBoardIds = p.boardIds.filter((id) => id !== board.id);
                    if (remainingBoardIds.length === 0) return null;
                    return {
                      ...p,
                      boardIds: remainingBoardIds,
                      boardNames: p.boardNames.filter((n) => n !== board.name),
                    };
                  })
                  .filter((p): p is PinterestPin => p !== null);
                const merged = mergePinsClient(withoutOnlyThisBoard, pagePins);
                loadedTotalCount = merged.length;
                allPinsRef.current = merged;
                return merged;
              });
            } else {
              setAllPins((prev) => {
                const merged = mergePinsClient(prev, pagePins);
                loadedTotalCount = merged.length;
                allPinsRef.current = merged;
                return merged;
              });
            }

            setSyncProgress((prev) => ({
              ...prev,
              loadedForCurrentBoard: boardLoaded,
              totalLoadedPins: loadedTotalCount || prev.totalLoadedPins,
            }));

            bookmark = step.nextBookmark;
            hasMore = Boolean(step.hasMore && bookmark);
            pageNumber++;
          }

          syncedBoardIds.push(board.id);
          completedBoards++;
          setSyncProgress((prev) => ({
            ...prev,
            currentBoardIndex: Math.min(boardsToSync.length, completedBoards + 1),
          }));
        };

        const workerCount = Math.min(BOARD_SYNC_CONCURRENCY, boardsToSync.length);
        await Promise.all(
          Array.from({ length: workerCount }, async () => {
            while (!syncCancelledRef.current) {
              const idx = nextBoardCursor++;
              if (idx >= boardsToSync.length) break;
              await syncSingleBoard(boardsToSync[idx], idx);
            }
          })
        );

        const completeRes = (await authFetch('/api/pinterest/sync', {
          method: 'POST',
          body: JSON.stringify({
            mode: 'complete',
            syncedBoardIds,
            partialError,
          }),
        }).catch(() => null)) as {
          preferences?: PinterestPublicConfigResponse['preferences'];
          selectedBoards?: PinterestBoard[];
        } | null;

        let latestConfig = configRef.current;
        if (completeRes?.preferences) {
          latestConfig = configRef.current
            ? { ...configRef.current, preferences: completeRes.preferences }
            : null;
          if (latestConfig) setConfig(latestConfig);
        }
        const latestBoards =
          completeRes?.selectedBoards?.length ? completeRes.selectedBoards : selectedBoardsRef.current;
        if (completeRes?.selectedBoards?.length) {
          setSelectedBoards(completeRes.selectedBoards);
        }

        hasLiveServerPinsRef.current = true;
        persistSnapshot({
          uid: user.uid,
          nextConfig: latestConfig,
          nextBoards: latestBoards,
          nextPins: allPinsRef.current,
          lastSyncAt:
            completeRes?.preferences?.lastSyncAt ??
            latestConfig?.preferences?.lastSyncAt ??
            new Date().toISOString(),
        });
      } catch (err: unknown) {
        const e = err as Partial<PinterestClientError>;
        const errMessage = e?.message || 'Pinterest sync interrupted.';
        partialError = errMessage;
        setErrorState({
          message: errMessage,
          code: e?.code || 'unknown_error',
          retryAfterSeconds: e?.retryAfterSeconds,
        });

        if (syncedBoardIds.length > 0 || e?.code === 'rate_limited') {
          await authFetch('/api/pinterest/sync', {
            method: 'POST',
            body: JSON.stringify({
              mode: 'complete',
              syncedBoardIds,
              partialError: errMessage,
            }),
          }).catch(() => {});
        }
      } finally {
        syncInFlightRef.current = false;
        setSyncProgress({
          active: false,
          currentBoardIndex: 0,
          totalBoards: 0,
          loadedForCurrentBoard: 0,
          estimatedForCurrentBoard: 0,
          totalLoadedPins: 0,
        });
      }
    },
    [user, authFetch, persistSnapshot]
  );

  // Load pins (non-blocking when cached pins exist) & respect 24h sync interval across cold restarts
  const refreshPinterestPinsView = useCallback(
    async (options?: { backgroundOnly?: boolean }) => {
      if (!user || !config?.connected) return;
      const hasExistingPins = allPinsRef.current.length > 0;
      if (!hasExistingPins && !options?.backgroundOnly) {
        setIsLoadingInitialPins(true);
      }

      try {
        const data = (await authFetch('/api/pinterest/pins')) as {
          pins: PinterestPin[];
          selectedBoards: PinterestBoard[];
          needsSync: boolean;
          staleBoardIds: string[];
          preferences?: PinterestPublicConfigResponse['preferences'];
        };

        if (activeUidRef.current !== user.uid) return;

        const nextBoards = data.selectedBoards || [];
        const selectedBoardIds = nextBoards.map((b) => b.id);
        const serverPins = data.pins || [];

        if (nextBoards.length > 0 || selectedBoardIds.length === 0) {
          setSelectedBoards(nextBoards);
        }

        const latestPrefs = data.preferences || config.preferences;
        const updatedConfig = data.preferences ? { ...config, preferences: data.preferences } : config;
        if (data.preferences) {
          setConfig(updatedConfig);
        }

        if (selectedBoardIds.length === 0) {
          setAllPins([]);
          hasLiveServerPinsRef.current = true;
          persistSnapshot({
            uid: user.uid,
            nextConfig: updatedConfig,
            nextBoards: [],
            nextPins: [],
            syncedBoardIds: [],
          });
          return;
        }

        if (serverPins.length > 0) {
          setAllPins(serverPins);
          allPinsRef.current = serverPins;
          hasLiveServerPinsRef.current = true;
          persistSnapshot({
            uid: user.uid,
            nextConfig: updatedConfig,
            nextBoards,
            nextPins: serverPins,
          });

          const shouldAutoSync =
            data.needsSync &&
            (data.staleBoardIds?.length || 0) > 0 &&
            latestPrefs.autoSyncEnabled &&
            Date.now() - lastAutoSyncAttemptRef.current > 15_000;

          if (shouldAutoSync) {
            lastAutoSyncAttemptRef.current = Date.now();
            void runProgressiveSync({ force: false, boardIds: data.staleBoardIds });
          }
          return;
        }

        // Server memory cache was empty (e.g., cold container restart). Check browser IndexedDB snapshot
        // so we render immediately and avoid forcing a redundant 1,500-pin API re-sync within 24h!
        let cachedSnap = clientCacheSnapshotRef.current;
        if (!cachedSnap) {
          cachedSnap = await readPinterestClientCache(user.uid);
          if (cachedSnap) clientCacheSnapshotRef.current = cachedSnap;
        }

        const selectedSet = new Set(selectedBoardIds);
        const filteredCachedPins = cachedSnap
          ? cachedSnap.pins.filter((p) =>
              (p.boardIds || [p.boardId]).some((id) => selectedSet.has(id))
            )
          : [];

        const decision = resolveStaleBoardsWithClientCache({
          selectedBoardIds,
          serverStaleBoardIds: data.staleBoardIds || [],
          cachedSnapshot: cachedSnap
            ? { ...cachedSnap, pins: filteredCachedPins }
            : null,
          autoSyncEnabled: latestPrefs.autoSyncEnabled,
          syncInterval: latestPrefs.syncInterval,
          lastSyncAt: latestPrefs.lastSyncAt,
        });

        if (decision.canUseClientPins && filteredCachedPins.length > 0) {
          if (allPinsRef.current.length === 0) {
            setAllPins(filteredCachedPins);
            allPinsRef.current = filteredCachedPins;
          }

          if (
            decision.boardsNeedingSync.length > 0 &&
            latestPrefs.autoSyncEnabled &&
            Date.now() - lastAutoSyncAttemptRef.current > 15_000
          ) {
            lastAutoSyncAttemptRef.current = Date.now();
            void runProgressiveSync({ force: false, boardIds: decision.boardsNeedingSync });
          }
          return;
        }

        setAllPins([]);
        if (
          data.needsSync &&
          (data.staleBoardIds?.length || 0) > 0 &&
          Date.now() - lastAutoSyncAttemptRef.current > 15_000
        ) {
          lastAutoSyncAttemptRef.current = Date.now();
          void runProgressiveSync({ force: false, boardIds: data.staleBoardIds });
        }
      } catch (err: unknown) {
        if (!options?.backgroundOnly) {
          const e = err as Partial<PinterestClientError>;
          setErrorState({
            message: e?.message || 'Unable to load Pinterest Pins.',
            code: e?.code || 'unknown_error',
            retryAfterSeconds: e?.retryAfterSeconds,
          });
        }
      } finally {
        setIsLoadingInitialPins(false);
      }
    },
    [user, config, authFetch, persistSnapshot, runProgressiveSync]
  );

  // Load/refresh pins when user switches to Pinterest tab (no heavy background preloading while inactive)
  useEffect(() => {
    if (!isPinterestActive || !user || !config?.connected) return;
    hasWarmedServerPinsRef.current = true;
    void refreshPinterestPinsView();
  }, [isPinterestActive, user, config?.connected, refreshPinterestPinsView]);

  const clearConnectTimers = useCallback(() => {
    if (popupPollRef.current !== null) {
      window.clearInterval(popupPollRef.current);
      popupPollRef.current = null;
    }
    if (connectHintTimerRef.current !== null) {
      window.clearTimeout(connectHintTimerRef.current);
      connectHintTimerRef.current = null;
    }
  }, []);

  useEffect(() => clearConnectTimers, [clearConnectTimers]);

  const cancelConnecting = useCallback(() => {
    clearConnectTimers();
    try {
      if (popupRef.current && !popupRef.current.closed) {
        popupRef.current.close();
      }
    } catch {}
    popupRef.current = null;
    setIsConnecting(false);
    setConnectingTimedHint(false);
  }, [clearConnectTimers]);

  // Listen for OAuth popup completion via postMessage
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as {
        type?: string;
        ok?: boolean;
        username?: string;
        error?: string;
        code?: PinterestErrorCode;
      } | null;
      if (!data || data.type !== 'thumbfeed_pinterest_oauth') return;

      clearConnectTimers();
      popupRef.current = null;
      setIsConnecting(false);
      setConnectingTimedHint(false);
      if (data.ok) {
        setLastOAuthUrl(null);
        setErrorState(null);
        setStatusNotice(
          data.username
            ? `Connected Pinterest account @${data.username}`
            : 'Pinterest account connected!'
        );
        void loadConfig();
      } else {
        setErrorState({
          message: data.error || 'Pinterest connection was cancelled or failed.',
          code: data.code || 'unknown_error',
        });
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [loadConfig, clearConnectTimers]);

  const fetchOAuthUrl = useCallback(async () => {
    const data = (await authFetch('/api/pinterest/oauth/url')) as {
      authUrl: string;
      redirectUri: string;
    };
    setLastOAuthUrl(data.authUrl);
    return data;
  }, [authFetch]);

  const connectPinterest = useCallback(async () => {
    clearConnectTimers();
    setErrorState(null);
    setConnectingTimedHint(false);
    setIsConnecting(true);
    try {
      const data = await fetchOAuthUrl();
      const popup = window.open(
        data.authUrl,
        'thumbfeed_pinterest_oauth',
        'width=620,height=740,resizable=yes,scrollbars=yes'
      );
      if (!popup) {
        setIsConnecting(false);
        setConnectingTimedHint(true);
        setErrorState({
          message:
            'Popup was blocked by your browser. Copy the OAuth link or use a Pinterest Access Token below.',
          code: 'unknown_error',
        });
        return;
      }

      popupRef.current = popup;

      connectHintTimerRef.current = window.setTimeout(() => {
        setConnectingTimedHint(true);
      }, 7000);

      popupPollRef.current = window.setInterval(() => {
        if (popup.closed) {
          clearConnectTimers();
          popupRef.current = null;
          setIsConnecting(false);
        }
      }, 500);
    } catch (err: unknown) {
      clearConnectTimers();
      setIsConnecting(false);
      const e = err as Partial<PinterestClientError>;
      setErrorState({
        message: e?.message || 'Unable to start Pinterest authorization.',
        code: e?.code || 'unknown_error',
      });
    }
  }, [clearConnectTimers, fetchOAuthUrl]);

  const connectWithToken = useCallback(
    async (input: { accessToken: string; apiEnvironment?: PinterestApiEnvironment | 'auto' }) => {
      clearConnectTimers();
      setIsConnecting(false);
      setConnectingTimedHint(false);
      setErrorState(null);

      const res = (await authFetch('/api/pinterest/connect-token', {
        method: 'POST',
        body: JSON.stringify(input),
      })) as {
        ok: boolean;
        apiEnvironment: PinterestApiEnvironment;
        username?: string | null;
        boardCount?: number;
        config: PinterestPublicConfigResponse;
      };

      setConfig(res.config);
      setLastOAuthUrl(null);
      const envLabel = res.apiEnvironment === 'sandbox' ? 'Sandbox' : 'Production';
      setStatusNotice(
        res.username
          ? `Connected Pinterest @${res.username} (${envLabel})`
          : `Connected to Pinterest (${envLabel})`
      );
      return res;
    },
    [authFetch, clearConnectTimers]
  );

  const completeManualOAuth = useCallback(
    async (callbackInput: string) => {
      clearConnectTimers();
      setIsConnecting(false);
      setConnectingTimedHint(false);
      setErrorState(null);

      const res = (await authFetch('/api/pinterest/oauth/complete', {
        method: 'POST',
        body: JSON.stringify({ callbackInput }),
      })) as {
        ok: boolean;
        username?: string | null;
        config: PinterestPublicConfigResponse;
      };

      setConfig(res.config);
      setLastOAuthUrl(null);
      setStatusNotice(
        res.username
          ? `Connected Pinterest account @${res.username}`
          : 'Pinterest account connected!'
      );
      return res;
    },
    [authFetch, clearConnectTimers]
  );

  const disconnectPinterest = useCallback(async () => {
    syncCancelledRef.current = true;
    setErrorState(null);
    await authFetch('/api/pinterest/disconnect', { method: 'POST' });
    hasWarmedServerPinsRef.current = false;
    hasLiveServerPinsRef.current = false;
    clientCacheSnapshotRef.current = null;
    if (user?.uid) {
      await clearPinterestClientCache(user.uid);
    } else {
      await clearPinterestClientCache();
    }
    setAllPins([]);
    setSelectedBoards([]);
    setActiveBoardId('all');
    setSearchQuery('');
    setStatusNotice('Pinterest disconnected and synced data cleared.');
    await loadConfig();
  }, [authFetch, loadConfig, user?.uid]);

  const testConnection = useCallback(async () => {
    return (await authFetch('/api/pinterest/test', { method: 'POST' })) as {
      ok: boolean;
      username?: string | null;
      boardCount?: number;
      message?: string;
    };
  }, [authFetch]);

  const saveAppCredentials = useCallback(
    async (input: { appId: string; appSecret: string; redirectUriOverride?: string }) => {
      const updated = (await authFetch('/api/pinterest/config', {
        method: 'POST',
        body: JSON.stringify(input),
      })) as PinterestPublicConfigResponse;
      setConfig(updated);
      setErrorState(null);
      return updated;
    },
    [authFetch]
  );

  const clearAppCredentials = useCallback(async () => {
    const updated = (await authFetch('/api/pinterest/config', {
      method: 'DELETE',
    })) as PinterestPublicConfigResponse;
    setConfig(updated);
    return updated;
  }, [authFetch]);

  const updatePreferences = useCallback(
    async (patch: {
      autoSyncEnabled?: boolean;
      syncInterval?: PinterestSyncInterval;
      layout?: PinterestGalleryLayout;
      columns?: number;
    }) => {
      if (patch.layout) {
        setLayout(patch.layout);
        try {
          localStorage.setItem('thumbfeed_pinterest_layout', patch.layout);
        } catch {}
      }
      if (typeof patch.columns === 'number') {
        setColumns(patch.columns);
        try {
          localStorage.setItem('thumbfeed_pinterest_columns', String(patch.columns));
        } catch {}
      }
      if (!user) return;
      const res = (await authFetch('/api/pinterest/preferences', {
        method: 'PATCH',
        body: JSON.stringify(patch),
      })) as { preferences: PinterestPublicConfigResponse['preferences'] };
      setConfig((prev) => (prev ? { ...prev, preferences: res.preferences } : prev));
    },
    [user, authFetch]
  );

  const fetchAvailableBoards = useCallback(
    async (forceRefresh = false) => {
      const res = (await authFetch(
        `/api/pinterest/boards${forceRefresh ? '?refresh=1' : ''}`
      )) as {
        boards: PinterestBoard[];
        selectedBoardIds: string[];
      };
      return res;
    },
    [authFetch]
  );

  const saveSelectedBoards = useCallback(
    async (boardIds: string[]) => {
      const res = (await authFetch('/api/pinterest/boards', {
        method: 'POST',
        body: JSON.stringify({ selectedBoardIds: boardIds }),
      })) as {
        selectedBoardIds: string[];
        preferences: PinterestPublicConfigResponse['preferences'];
      };

      const nextConfig = configRef.current
        ? { ...configRef.current, preferences: res.preferences }
        : null;
      if (nextConfig) setConfig(nextConfig);

      if (activeBoardId !== 'all' && !res.selectedBoardIds.includes(activeBoardId)) {
        setActiveBoardId('all');
      }

      // Immediately remove pins that belong ONLY to deselected boards
      const nextSet = new Set(res.selectedBoardIds);
      const filteredPins = allPinsRef.current
        .map((pin) => {
          const keptBoardIds = pin.boardIds.filter((id) => nextSet.has(id));
          if (keptBoardIds.length === 0) return null;
          return { ...pin, boardIds: keptBoardIds };
        })
        .filter((p): p is PinterestPin => p !== null);

      setAllPins(filteredPins);
      allPinsRef.current = filteredPins;

      if (res.selectedBoardIds.length > 0) {
        await runProgressiveSync({ force: false, boardIds: res.selectedBoardIds });
      } else {
        setSelectedBoards([]);
        setAllPins([]);
        if (user?.uid) {
          persistSnapshot({
            uid: user.uid,
            nextConfig,
            nextBoards: [],
            nextPins: [],
            syncedBoardIds: [],
          });
        }
      }
      return res;
    },
    [authFetch, activeBoardId, persistSnapshot, runProgressiveSync, user?.uid]
  );

  // Instant client-side board filter + Pinterest-only keyword search
  const filteredPins = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allPins.filter((pin) => {
      if (activeBoardId !== 'all' && !pin.boardIds.includes(activeBoardId)) {
        return false;
      }
      if (!q) return true;
      const titleMatch = (pin.title || '').toLowerCase().includes(q);
      const descMatch = (pin.description || '').toLowerCase().includes(q);
      const boardMatch = (pin.boardNames || []).some((b) => b.toLowerCase().includes(q));
      return titleMatch || descMatch || boardMatch;
    });
  }, [allPins, activeBoardId, searchQuery]);

  // Enriched board list with accurate loaded/known Pin counts for sidebar
  const sidebarBoards = useMemo(() => {
    const countMap = new Map<string, number>();
    for (const pin of allPins) {
      for (const bId of pin.boardIds) {
        countMap.set(bId, (countMap.get(bId) || 0) + 1);
      }
    }
    return selectedBoards.map((board) => {
      const loadedCount = countMap.get(board.id) || 0;
      return {
        ...board,
        pinCount: loadedCount > 0 ? loadedCount : board.pinCount,
      };
    });
  }, [selectedBoards, allPins]);

  return {
    config,
    loadingConfig,
    loadConfig,
    selectedBoards: sidebarBoards,
    allPins,
    filteredPins,
    activeBoardId,
    setActiveBoardId,
    searchQuery,
    setSearchQuery,
    layout,
    columns,
    errorState,
    setErrorState,
    statusNotice,
    setStatusNotice,
    isConnecting,
    connectingTimedHint,
    lastOAuthUrl,
    isLoadingInitialPins,
    syncProgress,
    connectPinterest,
    cancelConnecting,
    fetchOAuthUrl,
    connectWithToken,
    completeManualOAuth,
    disconnectPinterest,
    testConnection,
    saveAppCredentials,
    clearAppCredentials,
    updatePreferences,
    fetchAvailableBoards,
    saveSelectedBoards,
    runProgressiveSync,
    refreshPinterestPinsView,
  };
}
