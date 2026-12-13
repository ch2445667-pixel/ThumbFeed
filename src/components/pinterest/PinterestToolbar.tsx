'use client';

import React, { useEffect, useRef } from 'react';
import {
  CheckSquare,
  FolderCog,
  LayoutGrid,
  Columns3,
  Menu,
  RefreshCw,
  Search,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { PinterestGalleryLayout } from '../../lib/pinterestTypes';
import { PinterestSyncProgress } from '../../lib/usePinterest';

interface PinterestToolbarProps {
  boardTitle: string;
  pinCount: number;
  totalLoadedCount: number;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  columns: number;
  onColumnsChange: (cols: number) => void;
  layout: PinterestGalleryLayout;
  onLayoutChange: (layout: PinterestGalleryLayout) => void;
  syncProgress: PinterestSyncProgress;
  lastSyncAt?: string | null;
  onSyncNow: () => void;
  onManageBoards: () => void;
  onToggleSidebar?: () => void;
  canSelect?: boolean;
  isSelectionMode?: boolean;
  selectedCount?: number;
  onToggleSelectionMode?: () => void;
}

function formatSyncTimeAgo(iso?: string | null): string {
  if (!iso) return 'Not synced yet';
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms)) return 'Recently synced';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Synced just now';
  if (diffSec < 3600) return `Synced ${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `Synced ${Math.floor(diffSec / 3600)}h ago`;
  return `Synced ${Math.floor(diffSec / 86400)}d ago`;
}

export const PinterestToolbar: React.FC<PinterestToolbarProps> = ({
  boardTitle,
  pinCount,
  totalLoadedCount,
  searchQuery,
  onSearchChange,
  columns,
  onColumnsChange,
  layout,
  onLayoutChange,
  syncProgress,
  lastSyncAt,
  onSyncNow,
  onManageBoards,
  onToggleSidebar,
  canSelect = false,
  isSelectionMode = false,
  selectedCount = 0,
  onToggleSelectionMode,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleZoomOut = () => {
    if (columns < 6) onColumnsChange(columns + 1);
  };
  const handleZoomIn = () => {
    if (columns > 2) onColumnsChange(columns - 1);
  };

  return (
    <header className="sticky top-0 shrink-0 z-40 isolate gpu-layer h-14 bg-black border-b border-white/[0.10] md:rounded-t-[20px] flex items-center justify-between gap-2 px-3 sm:px-5 transition-colors select-none">
      {/* Left: Mobile menu + Board title + count + sync timestamp */}
      <div className="flex items-center gap-2 min-w-0 max-w-[170px] sm:max-w-[260px] shrink-0">
        {onToggleSidebar && (
          <button
            type="button"
            onClick={onToggleSidebar}
            aria-label="Toggle sidebar"
            className="p-1.5 rounded-[10px] text-white/70 hover:text-white hover:bg-white/[0.10] transition-colors md:hidden shrink-0 cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}

        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h1
              title={boardTitle}
              className="text-[13px] sm:text-sm font-semibold tracking-tight text-white truncate whitespace-nowrap"
            >
              {boardTitle}
            </h1>
            <span className="text-[10.5px] font-mono tabular-nums text-white/45 shrink-0">
              {pinCount.toLocaleString()}
            </span>
          </div>
          <p className="hidden lg:block text-[10px] text-white/40 truncate leading-none mt-0.5">
            {syncProgress.active
              ? `Syncing ${syncProgress.currentBoardName || 'boards'} (${syncProgress.loadedForCurrentBoard.toLocaleString()} Pins)...`
              : formatSyncTimeAgo(lastSyncAt)}
          </p>
        </div>
      </div>

      {/* Center: Pinterest-only Search Input */}
      <div className="flex-1 min-w-0 max-w-md sm:mx-2">
        <div
          className={`relative flex items-center h-9 rounded-[14px] glass-input pl-3 ${
            searchQuery ? 'pr-1.5' : 'pr-2'
          }`}
        >
          <Search className="w-3.5 h-3.5 text-white/50 shrink-0 mr-2" />
          <input
            ref={searchInputRef}
            type="text"
            role="searchbox"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={
              syncProgress.active
                ? `Searching ${totalLoadedCount.toLocaleString()} Pins loaded so far...`
                : 'Search Pinterest titles, descriptions or boards'
            }
            spellCheck={false}
            className="w-full min-w-0 bg-transparent text-xs text-white placeholder:text-white/40 outline-none border-none shadow-none"
          />

          {searchQuery ? (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="w-6 h-6 flex items-center justify-center rounded-[8px] text-white/55 hover:text-white hover:bg-white/[0.08] transition-colors shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="hidden lg:inline-flex items-center gap-0.5 rounded-[6px] border border-white/15 bg-white/[0.06] px-1.5 py-0.5 font-mono text-[10px] leading-none text-white/50 shrink-0">
              <span className="text-[9px]">⌘</span>K
            </kbd>
          )}
        </div>
      </div>

      {/* Right: Unified Liquid Glass Controls Capsule */}
      <div className="flex items-center shrink-0">
        <div className="flex items-center gap-1 rounded-[14px] glass-control p-1 h-9 select-none">
          {/* Zoom Slider */}
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={columns >= 6}
              className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 transition-colors cursor-pointer"
              title="Zoom out (more columns)"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min="2"
              max="6"
              step="1"
              value={8 - columns}
              onChange={(e) => onColumnsChange(8 - Number(e.target.value))}
              className="zoom-range-slider w-12 lg:w-16 h-1 bg-white/20 accent-white rounded-lg cursor-pointer outline-none mx-0.5"
              title={`${columns} columns`}
              aria-label="Adjust zoom slider"
            />

            <button
              type="button"
              onClick={handleZoomIn}
              disabled={columns <= 2}
              className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 transition-colors cursor-pointer"
              title="Zoom in (fewer columns)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          <span aria-hidden="true" className="hidden sm:block w-px h-4 bg-white/15 mx-0.5 shrink-0" />

          {/* Grid / Masonry Switcher */}
          <div className="flex items-center gap-0.5" role="group" aria-label="Layout mode">
            <button
              type="button"
              aria-pressed={layout === 'grid'}
              onClick={() => onLayoutChange('grid')}
              title="Grid View (structured columns)"
              className={`h-[26px] inline-flex items-center gap-1 rounded-[10px] text-xs font-medium px-2 transition-colors cursor-pointer ${
                layout === 'grid'
                  ? 'glass-active text-white'
                  : 'text-white/50 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <LayoutGrid className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Grid</span>
            </button>
            <button
              type="button"
              aria-pressed={layout === 'masonry'}
              onClick={() => onLayoutChange('masonry')}
              title="Masonry View (original aspect ratios)"
              className={`h-[26px] inline-flex items-center gap-1 rounded-[10px] text-xs font-medium px-2 transition-colors cursor-pointer ${
                layout === 'masonry'
                  ? 'glass-active text-white'
                  : 'text-white/50 hover:text-white hover:bg-white/[0.08]'
              }`}
            >
              <Columns3 className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden xl:inline">Masonry</span>
            </button>
          </div>

          <span aria-hidden="true" className="w-px h-4 bg-white/15 mx-0.5 shrink-0" />

          {/* Bulk Select Toggle */}
          {canSelect && pinCount > 0 && onToggleSelectionMode && (
            <>
              <button
                type="button"
                onClick={onToggleSelectionMode}
                aria-pressed={isSelectionMode || selectedCount > 0}
                title={isSelectionMode || selectedCount > 0 ? 'Exit selection mode' : 'Select Pins to move to Thumbnails'}
                className={`h-[26px] inline-flex items-center gap-1.5 px-2 rounded-[10px] text-xs font-medium transition-colors cursor-pointer ${
                  isSelectionMode || selectedCount > 0
                    ? 'bg-white text-black font-semibold'
                    : 'text-white/80 hover:text-white hover:bg-white/[0.10]'
                }`}
              >
                <CheckSquare className="w-3.5 h-3.5" />
                <span className="hidden lg:inline">
                  {selectedCount > 0 ? `Selected (${selectedCount})` : isSelectionMode ? 'Done' : 'Select'}
                </span>
              </button>
              <span aria-hidden="true" className="w-px h-4 bg-white/15 mx-0.5 shrink-0" />
            </>
          )}

          {/* Sync Now Button */}
          <button
            type="button"
            onClick={onSyncNow}
            disabled={syncProgress.active}
            title={syncProgress.active ? 'Syncing Pinterest boards...' : 'Sync Now'}
            aria-label="Sync Now"
            className="h-[26px] inline-flex items-center gap-1.5 px-2 rounded-[10px] text-xs font-medium text-white/80 hover:text-white hover:bg-white/[0.10] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncProgress.active ? 'animate-spin' : ''}`} />
            <span className="hidden lg:inline">Sync</span>
          </button>

          {/* Manage Boards Button */}
          <button
            type="button"
            onClick={onManageBoards}
            title="Manage Selected Boards"
            aria-label="Manage Selected Boards"
            className="h-[26px] inline-flex items-center gap-1.5 px-2 rounded-[10px] text-xs font-medium text-white/80 hover:text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
          >
            <FolderCog className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Boards</span>
          </button>
        </div>
      </div>
    </header>
  );
};

export default PinterestToolbar;
