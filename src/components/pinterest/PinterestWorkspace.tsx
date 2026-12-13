'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  ExternalLink,
  FolderCog,
  Loader2,
  LogIn,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';
import {
  PINTEREST_DEV_PORTAL_URL,
  PinterestApiEnvironment,
  PinterestBoard,
  PinterestGalleryLayout,
  PinterestPin,
  PinterestPublicConfigResponse,
} from '../../lib/pinterestTypes';
import { PinterestClientError, PinterestSyncProgress } from '../../lib/usePinterest';
import { PinterestIcon } from '../icons/PinterestIcon';
import { PinterestToolbar } from './PinterestToolbar';
import { PinterestGallery } from './PinterestGallery';
import { PinterestPinModal } from './PinterestPinModal';
import { PinterestBoardModal } from './PinterestBoardModal';
import { PinterestConnectOptions } from './PinterestConnectOptions';

const MAX_BULK_MOVE_PINS = 100;

interface PinterestWorkspaceProps {
  isSignedIn: boolean;
  onSignIn: () => void;
  config: PinterestPublicConfigResponse | null;
  loadingConfig: boolean;
  selectedBoards: PinterestBoard[];
  pins: PinterestPin[];
  totalLoadedCount: number;
  activeBoardId: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  layout: PinterestGalleryLayout;
  columns: number;
  onLayoutChange: (layout: PinterestGalleryLayout) => void;
  onColumnsChange: (cols: number) => void;
  syncProgress: PinterestSyncProgress;
  isLoadingInitialPins: boolean;
  isConnecting: boolean;
  connectingTimedHint: boolean;
  lastOAuthUrl: string | null;
  errorState: PinterestClientError | null;
  onClearError: () => void;
  statusNotice: string | null;
  onClearNotice: () => void;
  onConnect: () => void;
  onCancelConnect: () => void;
  onFetchOAuthUrl: () => Promise<{ authUrl: string; redirectUri: string }>;
  onConnectWithToken: (input: {
    accessToken: string;
    apiEnvironment?: PinterestApiEnvironment | 'auto';
  }) => Promise<unknown>;
  onCompleteManualOAuth: (callbackInput: string) => Promise<unknown>;
  onSyncNow: () => void;
  onOpenPinterestSettings: () => void;
  onFetchAvailableBoards: (forceRefresh?: boolean) => Promise<{
    boards: PinterestBoard[];
    selectedBoardIds: string[];
  }>;
  onSaveSelectedBoards: (boardIds: string[]) => Promise<unknown>;
  isBoardModalOpen: boolean;
  onOpenBoardModal: () => void;
  onCloseBoardModal: () => void;
  onToggleSidebar?: () => void;
  canMoveToThumbnails?: boolean;
  onMovePinsToThumbnails?: (pins: PinterestPin[]) => void;
  selectionResetNonce?: number;
}

export const PinterestWorkspace: React.FC<PinterestWorkspaceProps> = ({
  isSignedIn,
  onSignIn,
  config,
  loadingConfig,
  selectedBoards,
  pins,
  totalLoadedCount,
  activeBoardId,
  searchQuery,
  onSearchChange,
  layout,
  columns,
  onLayoutChange,
  onColumnsChange,
  syncProgress,
  isLoadingInitialPins,
  isConnecting,
  connectingTimedHint,
  lastOAuthUrl,
  errorState,
  onClearError,
  statusNotice,
  onClearNotice,
  onConnect,
  onCancelConnect,
  onFetchOAuthUrl,
  onConnectWithToken,
  onCompleteManualOAuth,
  onSyncNow,
  onOpenPinterestSettings,
  onFetchAvailableBoards,
  onSaveSelectedBoards,
  isBoardModalOpen,
  onOpenBoardModal,
  onCloseBoardModal,
  onToggleSidebar,
  canMoveToThumbnails = false,
  onMovePinsToThumbnails,
  selectionResetNonce = 0,
}) => {
  const [inspectedPin, setInspectedPin] = useState<PinterestPin | null>(null);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedPinIds, setSelectedPinIds] = useState<Set<string>>(() => new Set());
  const [selectionLimitHint, setSelectionLimitHint] = useState<string | null>(null);
  const [isOpeningMove, setIsOpeningMove] = useState(false);
  const lastSelectedPinIdRef = useRef<string | null>(null);

  useEffect(() => {
    setSelectedPinIds(new Set());
    setIsSelectionMode(false);
    setSelectionLimitHint(null);
    setIsOpeningMove(false);
    lastSelectedPinIdRef.current = null;
  }, [selectionResetNonce]);

  useEffect(() => {
    if (!isOpeningMove) return;
    const t = window.setTimeout(() => setIsOpeningMove(false), 1200);
    return () => window.clearTimeout(t);
  }, [isOpeningMove]);

  // Drop selected IDs that are no longer in the loaded pin set after disconnect/board deselection
  useEffect(() => {
    const validIds = new Set(pins.map((p) => p.id));
    setSelectedPinIds((prev) => {
      if (prev.size === 0) return prev;
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (validIds.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [pins]);

  useEffect(() => {
    if (!selectionLimitHint) return;
    const t = window.setTimeout(() => setSelectionLimitHint(null), 3200);
    return () => window.clearTimeout(t);
  }, [selectionLimitHint]);

  const selectedVisiblePins = useMemo(
    () => pins.filter((p) => selectedPinIds.has(p.id)),
    [pins, selectedPinIds]
  );

  const isActivelySelecting = isSelectionMode || selectedVisiblePins.length > 0;

  const handleToggleSelectionMode = useCallback(() => {
    setSelectionLimitHint(null);
    if (isActivelySelecting) {
      setIsSelectionMode(false);
      setSelectedPinIds(new Set());
      lastSelectedPinIdRef.current = null;
    } else {
      setIsSelectionMode(true);
    }
  }, [isActivelySelecting]);

  const handleClearSelection = useCallback(() => {
    setIsSelectionMode(false);
    setSelectedPinIds(new Set());
    setSelectionLimitHint(null);
    lastSelectedPinIdRef.current = null;
  }, []);

  const handleToggleSelectPin = useCallback(
    (pin: PinterestPin, opts?: { shiftKey?: boolean }) => {
      if (!canMoveToThumbnails) return;
      setSelectionLimitHint(null);

      setSelectedPinIds((prev) => {
        const next = new Set(prev);

        if (opts?.shiftKey && lastSelectedPinIdRef.current) {
          const anchorIdx = pins.findIndex((p) => p.id === lastSelectedPinIdRef.current);
          const targetIdx = pins.findIndex((p) => p.id === pin.id);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const start = Math.min(anchorIdx, targetIdx);
            const end = Math.max(anchorIdx, targetIdx);
            const shouldSelect = !prev.has(pin.id);
            for (let i = start; i <= end; i++) {
              const rangePin = pins[i];
              if (shouldSelect) {
                if (!next.has(rangePin.id) && next.size >= MAX_BULK_MOVE_PINS) {
                  setSelectionLimitHint(`You can move up to ${MAX_BULK_MOVE_PINS} pins per batch.`);
                  break;
                }
                next.add(rangePin.id);
              } else {
                next.delete(rangePin.id);
              }
            }
            lastSelectedPinIdRef.current = pin.id;
            return next;
          }
        }

        if (next.has(pin.id)) {
          next.delete(pin.id);
        } else {
          if (next.size >= MAX_BULK_MOVE_PINS) {
            setSelectionLimitHint(`You can move up to ${MAX_BULK_MOVE_PINS} pins per batch.`);
            return prev;
          }
          next.add(pin.id);
        }

        lastSelectedPinIdRef.current = pin.id;
        return next;
      });
    },
    [canMoveToThumbnails, pins]
  );

  const eligibleAllCount = Math.min(pins.length, MAX_BULK_MOVE_PINS);
  const allEligibleSelected =
    eligibleAllCount > 0 && selectedVisiblePins.length >= eligibleAllCount;

  const handleToggleSelectAll = useCallback(() => {
    setSelectionLimitHint(null);
    if (allEligibleSelected) {
      setSelectedPinIds(new Set());
      lastSelectedPinIdRef.current = null;
      return;
    }
    const next = new Set<string>();
    for (let i = 0; i < pins.length && next.size < MAX_BULK_MOVE_PINS; i++) {
      next.add(pins[i].id);
    }
    if (pins.length > MAX_BULK_MOVE_PINS) {
      setSelectionLimitHint(`Selected first ${MAX_BULK_MOVE_PINS} pins (max batch size).`);
    }
    setSelectedPinIds(next);
  }, [allEligibleSelected, pins]);

  const activeBoardObj =
    activeBoardId !== 'all'
      ? selectedBoards.find((b) => b.id === activeBoardId)
      : null;

  const boardTitle = activeBoardObj ? activeBoardObj.name : 'Pinterest';

  const needsReconnect =
    errorState?.code === 'token_expired' ||
    errorState?.code === 'insufficient_permissions' ||
    (config?.connected && config.connectionValid === false);

  return (
    <>
      <PinterestToolbar
        boardTitle={boardTitle}
        pinCount={pins.length}
        totalLoadedCount={totalLoadedCount}
        searchQuery={searchQuery}
        onSearchChange={onSearchChange}
        columns={columns}
        onColumnsChange={onColumnsChange}
        layout={layout}
        onLayoutChange={onLayoutChange}
        syncProgress={syncProgress}
        lastSyncAt={config?.preferences.lastSyncAt}
        onSyncNow={onSyncNow}
        onManageBoards={onOpenBoardModal}
        onToggleSidebar={onToggleSidebar}
        canSelect={canMoveToThumbnails && Boolean(config?.connected) && selectedBoards.length > 0}
        isSelectionMode={isActivelySelecting}
        selectedCount={selectedVisiblePins.length}
        onToggleSelectionMode={handleToggleSelectionMode}
      />

      <main className="feed-scroll relative z-[1] isolate flex-1 md:min-h-0 md:overflow-y-auto px-4 sm:px-6 lg:px-8 py-5">
        {/* Status / OAuth Success Banner */}
        {statusNotice && (
          <div className="mb-4 px-3.5 py-2.5 rounded-[14px] glass-card border-emerald-500/25 bg-emerald-500/10 text-xs text-emerald-200 flex items-center justify-between gap-2">
            <span>{statusNotice}</span>
            <button
              type="button"
              onClick={onClearNotice}
              aria-label="Dismiss"
              className="text-emerald-200/70 hover:text-white cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Progressive Sync Banner */}
        {syncProgress.active && (
          <div className="mb-4 px-3.5 py-2.5 rounded-[14px] glass-card flex flex-wrap items-center justify-between gap-3 text-xs text-white/85">
            <div className="flex items-center gap-2.5 min-w-0">
              <Loader2 className="w-4 h-4 animate-spin text-[#E60023] shrink-0" />
              <div className="min-w-0">
                <span className="font-medium text-white">
                  Syncing {syncProgress.currentBoardName || 'Pinterest boards'}
                </span>
                <span className="text-white/55 ml-2 tabular-nums">
                  Board {syncProgress.currentBoardIndex}/{syncProgress.totalBoards} ·{' '}
                  {syncProgress.loadedForCurrentBoard.toLocaleString()}
                  {syncProgress.estimatedForCurrentBoard > 0
                    ? ` / ~${syncProgress.estimatedForCurrentBoard.toLocaleString()}`
                    : ''}{' '}
                  Pins
                </span>
              </div>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-white/50">
              {totalLoadedCount.toLocaleString()} loaded
            </span>
          </div>
        )}

        {/* Non-blocking Error Banner (when pins already exist or partial failure) */}
        {errorState && (
          <div className="mb-4 p-3.5 rounded-[16px] border border-red-500/30 bg-red-500/10 text-xs text-red-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <AlertTriangle className="w-4 h-4 text-red-300 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold text-white">
                  {errorState.code === 'rate_limited'
                    ? 'Pinterest API Rate Limit Reached'
                    : errorState.code === 'trial_restriction'
                      ? 'Pinterest Trial API Limitation'
                      : needsReconnect
                        ? 'Pinterest Session Expired'
                        : 'Pinterest Sync Notice'}
                </div>
                <p className="text-red-200/85">{errorState.message}</p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {needsReconnect ? (
                <button
                  type="button"
                  onClick={onConnect}
                  className="px-3 py-1.5 rounded-[9px] bg-white text-black font-semibold text-[11px] cursor-pointer"
                >
                  Reconnect Pinterest
                </button>
              ) : errorState.code === 'missing_credentials' ? (
                <button
                  type="button"
                  onClick={onOpenPinterestSettings}
                  className="px-3 py-1.5 rounded-[9px] glass-control font-medium text-[11px] text-white cursor-pointer"
                >
                  Open Pinterest Settings
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSyncNow}
                  className="px-3 py-1.5 rounded-[9px] glass-control font-medium text-[11px] text-white cursor-pointer"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={onClearError}
                aria-label="Dismiss error"
                className="p-1 text-white/60 hover:text-white cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Main Content States */}
        {!isSignedIn ? (
          <div className="flex flex-col items-center justify-center py-20 px-6 text-center max-w-md mx-auto my-8 rounded-[22px] glass-card">
            <div className="w-12 h-12 rounded-[14px] glass-control flex items-center justify-center mb-4">
              <PinterestIcon className="w-6 h-6 text-[#E60023]" />
            </div>
            <h2 className="text-base font-semibold text-white">Sign in to connect Pinterest</h2>
            <p className="text-xs text-white/60 mt-1.5 leading-relaxed">
              Your Pinterest boards and OAuth connection are kept strictly private to your ThumbFeed
              account.
            </p>
            <button
              type="button"
              onClick={onSignIn}
              className="mt-5 px-4 py-2 rounded-[11px] bg-white text-black hover:bg-white/90 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign in with Google</span>
            </button>
          </div>
        ) : loadingConfig && !config ? (
          <div className="flex items-center justify-center py-24 gap-2 text-xs text-white/50">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading Pinterest workspace...</span>
          </div>
        ) : !config?.connected ? (
          /* First-Time Empty Connection Screen (OAuth OR Direct Access Token) */
          <div className="flex flex-col items-center justify-center py-12 px-6 text-center max-w-lg mx-auto my-8 rounded-[22px] glass-card space-y-4">
            <div className="w-14 h-14 rounded-[16px] glass-control flex items-center justify-center shadow-lg">
              <PinterestIcon className="w-7 h-7 text-[#E60023]" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">
                Connect your Pinterest account
              </h2>
              <p className="text-xs text-white/60 leading-relaxed">
                {config?.configured
                  ? 'Import and browse selected Pinterest boards in a dedicated read-only creative feed, kept completely separate from your ThumbFeed library.'
                  : 'Connect using a Pinterest Access Token below, or configure Pinterest App credentials in Settings for browser OAuth.'}
              </p>
            </div>

            {!config?.configured && config?.isAdmin && (
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={onOpenPinterestSettings}
                  className="px-4 py-2 rounded-[11px] glass-control text-xs font-medium text-white/85 hover:text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Add App ID &amp; Secret in Settings</span>
                </button>
                <a
                  href={PINTEREST_DEV_PORTAL_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3.5 py-2 rounded-[11px] glass-control text-xs font-medium text-white/75 hover:text-white flex items-center gap-1.5"
                >
                  <span>Developer Portal</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}

            <PinterestConnectOptions
              configured={Boolean(config?.configured)}
              isConnecting={isConnecting}
              connectingTimedHint={connectingTimedHint}
              lastOAuthUrl={lastOAuthUrl}
              onConnectOAuth={onConnect}
              onCancelConnect={onCancelConnect}
              onFetchOAuthUrl={onFetchOAuthUrl}
              onConnectWithToken={onConnectWithToken}
              onCompleteManualOAuth={onCompleteManualOAuth}
              onOpenSettings={config?.configured ? onOpenPinterestSettings : undefined}
            />
          </div>
        ) : selectedBoards.length === 0 ? (
          /* Connected, No Boards Selected */
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center max-w-md mx-auto my-8 rounded-[22px] glass-card space-y-4">
            <div className="w-12 h-12 rounded-[14px] glass-control flex items-center justify-center">
              <FolderCog className="w-6 h-6 text-white/75" />
            </div>
            <div className="space-y-1.5">
              <h2 className="text-base font-semibold text-white">No Pinterest boards selected</h2>
              <p className="text-xs text-white/60 leading-relaxed">
                Choose the specific Pinterest boards you want to view in ThumbFeed. Nothing is synced
                until you select a board.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenBoardModal}
              className="px-4 py-2 rounded-[11px] bg-white text-black hover:bg-white/90 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <FolderCog className="w-3.5 h-3.5" />
              <span>Select Pinterest Boards</span>
            </button>
          </div>
        ) : isLoadingInitialPins && pins.length === 0 && !syncProgress.active ? (
          <div className="flex items-center justify-center py-24 gap-2 text-xs text-white/50">
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>Loading synchronized Pins...</span>
          </div>
        ) : pins.length === 0 ? (
          /* Empty Board or Empty Search */
          <div className="flex flex-col items-center justify-center py-16 px-6 text-center max-w-sm mx-auto my-8 rounded-[20px] glass-card space-y-3">
            <PinterestIcon className="w-7 h-7 text-white/40" />
            <h3 className="text-sm font-medium text-white/90">
              {searchQuery ? 'No matching Pins found' : 'No Pins loaded for this view'}
            </h3>
            <p className="text-xs text-white/55">
              {searchQuery
                ? 'Try clearing your search terms or selecting All Pins.'
                : syncProgress.active
                  ? 'Syncing your Pins now...'
                  : 'This board currently has no Pins, or needs a fresh sync.'}
            </p>
            <div className="flex gap-2 pt-1">
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => onSearchChange('')}
                  className="px-3.5 py-1.5 rounded-[10px] glass-control text-xs font-medium text-white cursor-pointer"
                >
                  Clear Search
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onSyncNow}
                  disabled={syncProgress.active}
                  className="px-3.5 py-1.5 rounded-[10px] glass-control text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${syncProgress.active ? 'animate-spin' : ''}`} />
                  <span>Sync Now</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className={isActivelySelecting ? 'pb-24' : ''}>
            <PinterestGallery
              pins={pins}
              columns={columns}
              layout={layout}
              onInspectPin={setInspectedPin}
              scrollRestoreKey={`${activeBoardId}:${layout}:${searchQuery}`}
              selectable={canMoveToThumbnails}
              selectionMode={isActivelySelecting}
              selectedPinIds={selectedPinIds}
              onToggleSelectPin={handleToggleSelectPin}
            />
          </div>
        )}

        {/* Floating Bulk Move-to-Thumbnails Action Bar */}
        {canMoveToThumbnails && isActivelySelecting && pins.length > 0 && (
          <div className="sticky bottom-4 z-30 mt-4 flex justify-center pointer-events-none">
            <div className="pointer-events-auto flex flex-wrap items-center gap-2 sm:gap-3 px-3.5 py-2.5 rounded-[16px] glass-popover border border-white/15 shadow-[0_18px_40px_rgba(0,0,0,0.75)] max-w-full">
              <div className="flex items-center gap-2 text-xs text-white/90 pl-1">
                <CheckSquare className="w-4 h-4 text-white shrink-0" />
                <span className="font-semibold tabular-nums">
                  {selectedVisiblePins.length} selected
                </span>
                {selectionLimitHint && (
                  <span className="text-[11px] text-amber-300 hidden sm:inline">
                    · {selectionLimitHint}
                  </span>
                )}
              </div>

              <span aria-hidden="true" className="w-px h-4 bg-white/15 shrink-0" />

              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="px-2.5 py-1.5 rounded-[9px] glass-control text-xs font-medium text-white/85 hover:text-white cursor-pointer whitespace-nowrap"
              >
                {allEligibleSelected
                  ? 'Deselect All'
                  : pins.length > MAX_BULK_MOVE_PINS
                    ? `Select First ${MAX_BULK_MOVE_PINS}`
                    : `Select All (${pins.length})`}
              </button>

              <button
                type="button"
                onClick={handleClearSelection}
                className="px-2.5 py-1.5 rounded-[9px] text-xs font-medium text-white/60 hover:text-white hover:bg-white/[0.08] cursor-pointer whitespace-nowrap"
              >
                Cancel
              </button>

              <button
                type="button"
                disabled={selectedVisiblePins.length === 0 || !onMovePinsToThumbnails || isOpeningMove}
                onClick={() => {
                  if (selectedVisiblePins.length > 0 && onMovePinsToThumbnails) {
                    setIsOpeningMove(true);
                    onMovePinsToThumbnails(selectedVisiblePins);
                  }
                }}
                className="px-4 py-1.5 rounded-[10px] bg-white text-black hover:bg-white/90 disabled:opacity-60 text-xs font-semibold flex items-center gap-1.5 shadow-sm cursor-pointer whitespace-nowrap active:scale-[0.98] transition-all"
              >
                {isOpeningMove ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Preparing ({selectedVisiblePins.length})...</span>
                  </>
                ) : (
                  <>
                    <span>Move to Thumbnails ({selectedVisiblePins.length})</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </>
                )}
              </button>
            </div>
          </div>
        )}
      </main>

      <PinterestBoardModal
        isOpen={isBoardModalOpen}
        onClose={onCloseBoardModal}
        initialSelectedIds={config?.preferences.selectedBoardIds || []}
        onFetchBoards={onFetchAvailableBoards}
        onSaveSelection={onSaveSelectedBoards}
      />

      <PinterestPinModal
        pin={inspectedPin}
        onClose={() => setInspectedPin(null)}
      />
    </>
  );
};

export default PinterestWorkspace;
