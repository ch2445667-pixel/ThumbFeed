'use client';

import React, { useRef, useEffect, useState, useTransition } from 'react';
import {
  Search,
  X,
  ZoomIn,
  ZoomOut,
  Shuffle,
  Menu,
  Plus,
} from 'lucide-react';

interface AppHeaderProps {
  query: string;
  onQueryChange: (q: string) => void;
  resultCount: number;
  selectedNiche?: string;
  hasActiveContext?: boolean;
  onClearContext?: () => void;
  columns: number;
  onColumnsChange: (cols: number) => void;
  showCardInfo: boolean;
  onToggleCardInfo: (val?: boolean) => void;
  onShuffle?: () => void;
  onOpenAdd?: () => void;
  isSidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
}

export const AppHeader: React.FC<AppHeaderProps> = React.memo(({
  query,
  onQueryChange,
  selectedNiche = 'Thumbnail',
  hasActiveContext = false,
  onClearContext,
  columns,
  onColumnsChange,
  showCardInfo,
  onToggleCardInfo,
  onShuffle,
  onOpenAdd,
  onToggleSidebar,
}) => {
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [activeShowCardInfo, setActiveShowCardInfo] = useState(showCardInfo);
  const [, startViewTransition] = useTransition();

  useEffect(() => {
    setActiveShowCardInfo(showCardInfo);
  }, [showCardInfo]);

  const handleSelectViewMode = (nextVal: boolean) => {
    if (nextVal === activeShowCardInfo) return;
    setActiveShowCardInfo(nextVal);
    startViewTransition(() => {
      onToggleCardInfo(nextVal);
    });
  };

  // Global Ctrl+K / Cmd+K shortcut to focus search
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleZoomIn = () => {
    if (columns > 2) onColumnsChange(columns - 1);
  };

  const handleZoomOut = () => {
    if (columns < 6) onColumnsChange(columns + 1);
  };

  return (
    <header className="sticky top-0 shrink-0 z-40 isolate gpu-layer h-14 bg-black border-b border-white/[0.10] md:rounded-t-[20px] flex items-center justify-between gap-2 px-3 sm:px-5 transition-colors select-none">

      {/* Left: Mobile menu button + Active View Label */}
      <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 max-w-[116px] sm:max-w-[220px] md:max-w-[260px] shrink-0">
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

        <h1
          data-testid="topbar-view-title"
          title={selectedNiche}
          className="text-[13px] sm:text-sm font-semibold tracking-tight text-white truncate whitespace-nowrap"
        >
          {selectedNiche}
        </h1>

        {hasActiveContext && onClearContext && (
          <button
            type="button"
            onClick={onClearContext}
            aria-label="Back to Thumbnail"
            title="Back to Thumbnail"
            className="hidden sm:inline-flex p-1 rounded-[8px] text-white/50 hover:text-white hover:bg-white/[0.10] transition-colors shrink-0 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {/* Center: Recessed Liquid Glass Search Input (14px outer, 8px inset -> 6px badge) */}
      <div className="flex-1 min-w-0 max-w-md sm:mx-3">
        <div
          data-testid="topbar-search-box"
          className={`relative flex items-center h-9 rounded-[14px] glass-input pl-3 ${
            query ? 'pr-1.5' : 'pr-2'
          }`}
        >
          <Search className="w-3.5 h-3.5 text-white/50 shrink-0 mr-2" />
          <input
            ref={searchInputRef}
            type="text"
            role="searchbox"
            autoComplete="off"
            suppressHydrationWarning
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            placeholder="Search titles, creators or keywords"
            spellCheck={false}
            className="w-full min-w-0 bg-transparent text-xs text-white placeholder:text-white/40 outline-none focus:outline-none focus-visible:outline-none border-none shadow-none"
          />

          {query ? (
            <button
              type="button"
              onClick={() => onQueryChange('')}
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

      {/* Right: Single Unified Liquid Glass Control Capsule (14px outer - 4px padding = 10px inner radius) */}
      <div className="flex items-center shrink-0">
        <div
          data-testid="topbar-zoom-control"
          className="flex items-center gap-1 rounded-[14px] glass-control p-1 h-9 select-none"
        >
          {/* Zoom Out / Slider / Zoom In */}
          <div className="hidden sm:flex items-center gap-1">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={columns >= 6}
              className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:hover:bg-transparent transition-colors cursor-pointer"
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
              suppressHydrationWarning
              value={8 - columns}
              onChange={(e) => onColumnsChange(8 - Number(e.target.value))}
              className="zoom-range-slider w-14 lg:w-20 h-1 bg-white/20 accent-white rounded-lg cursor-pointer outline-none mx-0.5"
              title={`${columns} columns`}
              aria-label="Adjust zoom slider"
            />

            <button
              type="button"
              onClick={handleZoomIn}
              disabled={columns <= 2}
              className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/60 hover:text-white hover:bg-white/[0.08] disabled:opacity-25 disabled:hover:bg-transparent transition-colors cursor-pointer"
              title="Zoom in (fewer columns)"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>

          {onShuffle && (
            <>
              <span
                aria-hidden="true"
                className="hidden sm:block w-px h-4 bg-white/15 mx-0.5 shrink-0"
              />
              <button
                type="button"
                data-testid="topbar-shuffle-btn"
                onClick={onShuffle}
                className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/75 hover:text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
                title="Shuffle Feed Order"
                aria-label="Shuffle feed"
              >
                <Shuffle className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <span
            aria-hidden="true"
            className="w-px h-4 bg-white/15 mx-0.5 shrink-0"
          />

          {/* Gallery / Detail View Toggle inside the same box (fixed desktop width + continuous smooth label glide) */}
          <div
            data-testid="topbar-view-toggle"
            className="flex items-center justify-between gap-0.5 md:w-[106px]"
          >
            <button
              type="button"
              aria-pressed={!activeShowCardInfo}
              onClick={() => handleSelectViewMode(false)}
              title="Gallery view (clean thumbnails only)"
              className={`h-[26px] inline-flex items-center justify-center rounded-[10px] text-xs leading-none font-medium cursor-pointer transition-[color,background-color,padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                !activeShowCardInfo
                  ? 'text-white hover:bg-white/[0.08] px-2'
                  : 'text-white/45 hover:text-white hover:bg-white/[0.08] px-1.5'
              }`}
            >
              <svg
                className="w-[14px] h-[14px] stroke-current fill-none stroke-[1.7] stroke-linecap-round stroke-linejoin-round shrink-0"
                viewBox="0 0 24 24"
              >
                <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
                <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
                <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
                <rect x="13.5" y="13.5" width="7" height="7" rx="1.5" />
              </svg>
              <span
                aria-hidden={activeShowCardInfo}
                className={`hidden md:inline-flex items-center overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  !activeShowCardInfo
                    ? 'max-w-[54px] opacity-100 ml-1.5'
                    : 'max-w-0 opacity-0 ml-0'
                }`}
              >
                Gallery
              </span>
            </button>

            <button
              type="button"
              aria-pressed={activeShowCardInfo}
              onClick={() => handleSelectViewMode(true)}
              title="Detail view (with video titles & creators)"
              className={`h-[26px] inline-flex items-center justify-center rounded-[10px] text-xs leading-none font-medium cursor-pointer transition-[color,background-color,padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                activeShowCardInfo
                  ? 'text-white hover:bg-white/[0.08] px-2'
                  : 'text-white/45 hover:text-white hover:bg-white/[0.08] px-1.5'
              }`}
            >
              <svg
                className="w-[14px] h-[14px] stroke-current fill-none stroke-[1.7] stroke-linecap-round stroke-linejoin-round shrink-0"
                viewBox="0 0 24 24"
              >
                <rect x="3" y="3" width="18" height="18" rx="3" />
                <path d="M12 3v18M3 12h18" />
              </svg>
              <span
                aria-hidden={!activeShowCardInfo}
                className={`hidden md:inline-flex items-center overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  activeShowCardInfo
                    ? 'max-w-[54px] opacity-100 ml-1.5'
                    : 'max-w-0 opacity-0 ml-0'
                }`}
              >
                Detail
              </span>
            </button>
          </div>

          {/* Add Thumbnails Plus Icon inside the same box */}
          {onOpenAdd && (
            <>
              <span
                aria-hidden="true"
                className="w-px h-4 bg-white/15 mx-0.5 shrink-0"
              />
              <button
                type="button"
                data-testid="topbar-add-btn"
                onClick={onOpenAdd}
                className="w-[26px] h-[26px] flex items-center justify-center rounded-[10px] text-white/75 hover:text-white hover:bg-white/[0.10] transition-colors cursor-pointer"
                title="Add Thumbnails"
                aria-label="Add Thumbnails"
              >
                <Plus className="w-4 h-4" />
              </button>
            </>
          )}
        </div>
      </div>
    </header>
  );
});

AppHeader.displayName = 'AppHeader';
