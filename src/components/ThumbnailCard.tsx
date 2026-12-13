'use client';

import React, { useState, useRef, useEffect, useMemo, useSyncExternalStore } from 'react';
import { Trash2, Bookmark, Check, Plus, Folder, X, ImageOff } from 'lucide-react';
import { ThumbnailItem, CollectionBoard } from '../lib/types';
import { getCachedYouTubeDetail, resolveThumbnailDisplayMeta } from '../lib/youtubeMetadataCache';
import { formatShortViews } from '../lib/formatViews';
import { getStoredCollections, toggleThumbnailInCollection, saveCollection } from '../lib/storage';
import { sanitizeSafeImageSrc } from '../lib/urlSafety';
import {
  getResponsiveCardImageUrl,
  isImageLoaded,
  markImageLoaded,
  markImageFailed,
} from '../lib/imagePreload';

interface ThumbnailCardProps {
  item: ThumbnailItem;
  onInspect: (item: ThumbnailItem) => void;
  onDelete?: (item: ThumbnailItem) => void;
  index?: number;
  showCardInfo?: boolean;
  cardWidthPx?: number;
  collections?: CollectionBoard[];
  onCollectionsChange?: (cols: CollectionBoard[]) => void;
  isSignedIn?: boolean;
  onSignIn?: () => void;
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

function formatTimeAgo(dateStr?: string): string {
  if (!dateStr) return '';
  try {
    const d = new Date(dateStr).getTime();
    if (isNaN(d)) return '';
    const diff = (Date.now() - d) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`;
    if (diff < 31536000) return `${Math.floor(diff / 2592000)}mo ago`;
    return `${Math.floor(diff / 31536000)}y ago`;
  } catch {
    return '';
  }
}

export const ThumbnailCard = React.memo<ThumbnailCardProps>(({
  item,
  onInspect,
  onDelete,
  index = 0,
  showCardInfo = false,
  cardWidthPx = 340,
  collections: propCollections,
  onCollectionsChange,
  isSignedIn = false,
  onSignIn,
}) => {
  const [isBoardMenuOpen, setIsBoardMenuOpen] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [isCreatingBoard, setIsCreatingBoard] = useState(false);
  const [newBoardName, setNewBoardName] = useState('');
  const [localCollections, setLocalCollections] = useState<CollectionBoard[]>([]);

  const isClient = useIsClient();
  const dpr = isClient ? window.devicePixelRatio || 1 : 1;
  const preferredSrc = useMemo(
    () => getResponsiveCardImageUrl(item, cardWidthPx, dpr),
    [item, cardWidthPx, dpr]
  );
  const fullSafeUrl = useMemo(
    () => sanitizeSafeImageSrc(item.imageUrl) || '',
    [item.imageUrl]
  );

  const [imgSrc, setImgSrc] = useState<string>(preferredSrc);
  const [imgLoaded, setImgLoaded] = useState<boolean>(() =>
    isClient ? isImageLoaded(preferredSrc) : false
  );
  const [imgFailed, setImgFailed] = useState(false);

  const boardMenuRef = useRef<HTMLDivElement>(null);
  const savedTimerRef = useRef<number | null>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    if (!propCollections) {
      setLocalCollections(getStoredCollections());
    }
  }, [propCollections]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setImgSrc(preferredSrc);
    setImgLoaded(isImageLoaded(preferredSrc));
    setImgFailed(false);
  }, [preferredSrc]);

  // Handle cached images that finished decoding before onLoad attached
  useEffect(() => {
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && imgSrc) {
      markImageLoaded(imgSrc);
      setImgLoaded(true);
    }
  }, [imgSrc]);

  // Recover gracefully if an optimized variant stalls silently before onload/onerror
  useEffect(() => {
    if (!imgSrc || imgLoaded || imgFailed) return;
    const timer = window.setTimeout(() => {
      markImageFailed(imgSrc);
      if (fullSafeUrl && imgSrc !== fullSafeUrl) {
        setImgSrc(fullSafeUrl);
        setImgLoaded(isImageLoaded(fullSafeUrl));
      } else {
        setImgFailed(true);
      }
    }, 8000);
    return () => window.clearTimeout(timer);
  }, [imgSrc, imgLoaded, imgFailed, fullSafeUrl]);

  // Click outside or Escape to close board menu
  useEffect(() => {
    if (!isBoardMenuOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (boardMenuRef.current && !boardMenuRef.current.contains(e.target as Node)) {
        setIsBoardMenuOpen(false);
        setIsCreatingBoard(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsBoardMenuOpen(false);
        setIsCreatingBoard(false);
      }
    };
    window.addEventListener('mousedown', handleClickOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handleClickOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isBoardMenuOpen]);

  const activeCollections = propCollections ?? localCollections;
  const isSavedInAnyBoard = activeCollections.some((b) => b.thumbnailIds.includes(item.id));

  const triggerSavedFeedback = () => {
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    setJustSaved(true);
    savedTimerRef.current = window.setTimeout(() => {
      setJustSaved(false);
      savedTimerRef.current = null;
    }, 2500);
  };

  const handleToggleBoard = (boardId: string) => {
    if (!isSignedIn) return;
    const wasInBoard = activeCollections.find((b) => b.id === boardId)?.thumbnailIds.includes(item.id);
    const updated = toggleThumbnailInCollection(boardId, item.id);
    setLocalCollections(updated);
    if (onCollectionsChange) {
      onCollectionsChange(updated);
    }
    if (!wasInBoard) {
      triggerSavedFeedback();
    }
  };

  const handleCreateAndAddBoard = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSignedIn || !newBoardName.trim()) return;
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `board-${crypto.randomUUID().slice(0, 8)}`
        : `board-${Date.now()}`;
    const newBoard: CollectionBoard = {
      id: newId,
      name: newBoardName.trim(),
      thumbnailIds: [item.id],
      createdAt: new Date().toISOString(),
    };
    const updated = saveCollection(newBoard);
    setLocalCollections(updated);
    if (onCollectionsChange) {
      onCollectionsChange(updated);
    }
    setNewBoardName('');
    setIsCreatingBoard(false);
    triggerSavedFeedback();
  };

  const cachedYT = isClient ? getCachedYouTubeDetail(item) : null;
  const resolved = resolveThumbnailDisplayMeta(item, cachedYT);

  const displayCreator = resolved.creator;
  const displayTitle =
    resolved.title || (displayCreator ? `${displayCreator} Thumbnail` : '');

  const shortViews = formatShortViews(resolved.views);
  const displayViews = shortViews ? `${shortViews} views` : '';

  const displayTime =
    resolved.publishedTime || (isClient ? formatTimeAgo(item.createdAt) : '');

  const metaParts: string[] = [];
  if (displayCreator) metaParts.push(displayCreator);
  if (displayViews) metaParts.push(displayViews);
  if (displayTime) metaParts.push(displayTime);
  const metaLine = metaParts.join('  •  ');

  return (
    <div
      id={`thumbnail-card-${item.id}`}
      data-testid="thumbnail-card"
      role="button"
      tabIndex={0}
      aria-label={`Inspect ${displayTitle || item.title || 'thumbnail'}`}
      onClick={() => onInspect(item)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onInspect(item);
        }
      }}
      suppressHydrationWarning
      className={`group relative w-full cursor-pointer select-none rounded-[14px] glass-card ${
        isBoardMenuOpen
          ? 'z-40'
          : 'hover:-translate-y-0.5 active:translate-y-0 active:scale-[0.99]'
      } ${showCardInfo ? 'p-1.5 flex flex-col' : ''}`}
    >
      {/* Thumbnail artwork stage (16:9 ratio; 14px outer - 6px pad = 8px inner) */}
      <div
        className={`relative aspect-video w-full overflow-hidden bg-black/50 ${
          showCardInfo ? 'rounded-[8px]' : 'rounded-[13px]'
        }`}
      >
        {!imgFailed && !imgLoaded && imgSrc && (
          <div aria-hidden="true" className="absolute inset-0 skeleton pointer-events-none" />
        )}

        {!imgFailed && imgSrc ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            ref={imgRef}
            src={imgSrc}
            alt={displayTitle || item.title}
            referrerPolicy="no-referrer"
            onLoad={(e) => {
              const el = e.currentTarget;
              if (el.naturalWidth <= 1 && el.naturalHeight <= 1) {
                markImageFailed(imgSrc);
                if (fullSafeUrl && imgSrc !== fullSafeUrl) {
                  setImgSrc(fullSafeUrl);
                  setImgLoaded(isImageLoaded(fullSafeUrl));
                } else {
                  setImgFailed(true);
                }
                return;
              }
              markImageLoaded(imgSrc);
              setImgLoaded(true);
            }}
            onError={() => {
              markImageFailed(imgSrc);
              if (fullSafeUrl && imgSrc !== fullSafeUrl) {
                setImgSrc(fullSafeUrl);
                setImgLoaded(isImageLoaded(fullSafeUrl));
              } else {
                setImgFailed(true);
              }
            }}
            className={`block h-full w-full object-cover object-center transition-[transform,opacity] duration-200 ease-out group-hover:scale-[1.02] ${
              imgLoaded ? 'opacity-100' : 'opacity-0'
            }`}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
            width={item.width ?? 1280}
            height={item.height ?? 720}
            loading={index < 8 ? 'eager' : 'lazy'}
            decoding="async"
            fetchPriority={index < 4 ? 'high' : 'auto'}
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[#090a0d] text-white/30">
            <ImageOff className="h-5 w-5" />
            <span className="text-[10px] font-medium text-white/35">Preview unavailable</span>
          </div>
        )}

        {/* Subtle hover overlay */}
        <div className="absolute inset-0 bg-gradient-to-t from-black/50 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-200 pointer-events-none" />

        {/* Delete (admin / creator only) */}
        {onDelete && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDelete(item);
            }}
            title="Delete thumbnail"
            aria-label="Delete thumbnail"
            className="absolute right-2 top-2 z-10 grid h-7 w-7 place-items-center rounded-md border border-white/10 bg-black/75 text-white/75 opacity-0 transition-opacity duration-150 hover:bg-red-500 hover:text-white hover:border-transparent group-hover:opacity-100 focus-visible:opacity-100 active:scale-95 shadow-sm"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        )}

        {/* Category badge overlay on thumbnail when in Image 1 mode (thumbnails only) */}
        {!showCardInfo && item.niche && item.niche !== 'All' && (
          <div className="absolute left-2 bottom-2 z-10 opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none">
            <span className="px-2 py-0.5 rounded-md bg-black/80 border border-white/15 text-[10px] font-medium text-white/90">
              {item.niche}
            </span>
          </div>
        )}
      </div>

      {/* Hover Save to Board Selector (rendered outside overflow-hidden stage so popover is never clipped) */}
      <div
        className={`absolute z-30 ${showCardInfo ? 'left-3.5 top-3.5' : 'left-2 top-2'}`}
        ref={boardMenuRef}
      >
        <button
          type="button"
          data-testid="card-board-btn"
          onClick={(e) => {
            e.stopPropagation();
            setIsBoardMenuOpen((prev) => !prev);
          }}
          title={isSavedInAnyBoard ? 'Saved in Board' : 'Save to Board'}
          aria-label="Save to Board"
          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-[11px] font-medium transition-opacity duration-150 shadow-md cursor-pointer ${
            justSaved || isBoardMenuOpen
              ? 'border-white/30 bg-black/85 text-white opacity-100'
              : 'border-white/20 bg-black/75 text-white/90 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-black/90 hover:border-white/35 hover:text-white active:scale-95'
          }`}
        >
          <Bookmark className={`h-3 w-3 ${isSavedInAnyBoard ? 'fill-white text-white' : ''}`} />
          <span>{justSaved ? 'Saved' : 'Board'}</span>
        </button>

        {/* Board Dropdown Menu */}
        {isBoardMenuOpen && (
          <div
            data-testid="card-board-popover"
            onClick={(e) => e.stopPropagation()}
            className="absolute left-0 top-8 z-50 w-52 rounded-[14px] glass-popover p-2 animate-in fade-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-white/[0.08] mb-1.5">
              <span className="text-[11px] font-semibold text-white/90">Save to Board</span>
              <button
                type="button"
                onClick={() => setIsBoardMenuOpen(false)}
                aria-label="Close board menu"
                className="p-0.5 rounded text-white/40 hover:text-white cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            </div>

            {!isSignedIn ? (
              <div className="px-2 py-2.5 text-center space-y-2">
                <p className="text-[11px] text-white/55">
                  Sign in with Google to save thumbnails to your boards.
                </p>
                {onSignIn && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsBoardMenuOpen(false);
                      onSignIn();
                    }}
                    className="w-full py-1.5 px-2.5 rounded-[6px] bg-white text-black text-xs font-semibold hover:bg-white/90 transition-colors cursor-pointer"
                  >
                    Sign in with Google
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Boards List */}
                <div className="max-h-40 overflow-y-auto space-y-0.5 pr-0.5">
                  {activeCollections.length === 0 ? (
                    <div className="px-2 py-2 text-[11px] text-white/40 text-center">
                      No boards created yet
                    </div>
                  ) : (
                    activeCollections.map((board) => {
                      const isIncluded = board.thumbnailIds.includes(item.id);
                      return (
                        <button
                          key={board.id}
                          type="button"
                          onClick={() => handleToggleBoard(board.id)}
                          className={`w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-[6px] text-xs font-medium transition-colors text-left cursor-pointer ${
                            isIncluded
                              ? 'bg-white/10 text-white'
                              : 'text-white/70 hover:text-white hover:bg-white/[0.06]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Folder className={`w-3.5 h-3.5 shrink-0 ${isIncluded ? 'text-white' : 'text-white/40'}`} />
                            <span className="truncate">{board.name}</span>
                          </div>
                          {isIncluded && <Check className="w-3.5 h-3.5 text-white shrink-0" />}
                        </button>
                      );
                    })
                  )}
                </div>

                {/* Quick New Board Form */}
                <div className="pt-1.5 mt-1 border-t border-white/[0.08]">
                  {isCreatingBoard ? (
                    <form onSubmit={handleCreateAndAddBoard} className="flex items-center gap-1">
                      <input
                        type="text"
                        value={newBoardName}
                        onChange={(e) => setNewBoardName(e.target.value)}
                        placeholder="Board name..."
                        autoFocus
                        className="w-full rounded-md border border-white/15 bg-white/[0.06] px-2 py-1 text-xs text-white placeholder-white/40 focus:outline-none"
                      />
                      <button
                        type="submit"
                        disabled={!newBoardName.trim()}
                        className="p-1 rounded bg-white text-black disabled:opacity-40 hover:bg-white/90 cursor-pointer"
                      >
                        <Check className="w-3 h-3 stroke-[2.5]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setIsCreatingBoard(false);
                          setNewBoardName('');
                        }}
                        className="p-1 text-white/40 hover:text-white cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </form>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setIsCreatingBoard(true)}
                      className="w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] text-white/60 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Create new board</span>
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      {/* Details / Metadata Footer (Image 2 style, fixed height for crisp virtualized row rhythm) */}
      {showCardInfo && (
        <div className="flex flex-col justify-between pt-2.5 pb-1 px-1 h-[68px]" suppressHydrationWarning>
          <h4
            title={displayTitle || item.title}
            suppressHydrationWarning
            className="line-clamp-2 text-xs font-semibold leading-snug text-white group-hover:text-white transition-colors"
          >
            {displayTitle || item.title || 'Untitled Thumbnail'}
          </h4>

          {metaLine && (
            <p className="mt-1 text-[11px] text-white/60 truncate font-normal">
              {metaLine}
            </p>
          )}
        </div>
      )}
    </div>
  );
});

ThumbnailCard.displayName = 'ThumbnailCard';

export default ThumbnailCard;
