'use client';

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CollectionBoard, ThumbnailItem } from '../lib/types';
import { ThumbnailCard } from './ThumbnailCard';

interface VirtualizedGalleryGridProps {
  items: ThumbnailItem[];
  columns: number;
  showCardInfo: boolean;
  onInspect: (item: ThumbnailItem) => void;
  onDelete?: (item: ThumbnailItem) => void;
  collections: CollectionBoard[];
  onCollectionsChange: (cols: CollectionBoard[]) => void;
  isSignedIn: boolean;
  onSignIn: () => void;
  scrollRestoreKey: string;
}

const SCROLL_STORAGE_PREFIX = 'thumbfeed_scroll_v1:';
const memoryScrollPositions = new Map<string, number>();

function resolveResponsiveColumns(targetColumns: number, viewportWidth: number): number {
  if (viewportWidth < 640) {
    return targetColumns >= 5 ? 2 : 1;
  }
  if (viewportWidth < 768) {
    return targetColumns >= 5 ? 3 : 2;
  }
  if (viewportWidth < 1024) {
    if (targetColumns === 2) return 2;
    if (targetColumns >= 5) return 4;
    return 3;
  }
  return Math.min(6, Math.max(2, targetColumns));
}

function getFallbackGridColsClass(columns: number): string {
  switch (columns) {
    case 2:
      return 'grid-cols-1 sm:grid-cols-2';
    case 3:
      return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3';
    case 4:
      return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4';
    case 5:
      return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5';
    case 6:
      return 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6';
    default:
      return 'grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4';
  }
}

function resolveActiveScrollParent(el: HTMLElement | null): HTMLElement | null {
  if (!el || typeof window === 'undefined') return null;
  let current: HTMLElement | null = el.parentElement;
  while (current && current !== document.body && current !== document.documentElement) {
    const style = window.getComputedStyle(current);
    if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
      return current;
    }
    current = current.parentElement;
  }
  return null;
}

export const VirtualizedGalleryGrid: React.FC<VirtualizedGalleryGridProps> = React.memo(({
  items,
  columns,
  showCardInfo,
  onInspect,
  onDelete,
  collections,
  onCollectionsChange,
  isSignedIn,
  onSignIn,
  scrollRestoreKey,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState<{
    containerWidth: number;
    viewportWidth: number;
    viewportHeight: number;
    relOffset: number;
  }>({
    containerWidth: 0,
    viewportWidth: 1280,
    viewportHeight: 800,
    relOffset: 0,
  });

  const restoredForKeyRef = useRef<string>('');
  const latestKeyRef = useRef<string>(scrollRestoreKey);
  latestKeyRef.current = scrollRestoreKey;

  // One-time subtle staggered reveal for visible cards when the initial loading curtain lifts
  const [isCardRevealActive, setIsCardRevealActive] = useState(false);
  const hasPlayedCardRevealRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined' || hasPlayedCardRevealRef.current) return;

    let clearTimer: number | null = null;
    const startReveal = () => {
      if (hasPlayedCardRevealRef.current) return;
      hasPlayedCardRevealRef.current = true;
      setIsCardRevealActive(true);
      clearTimer = window.setTimeout(() => {
        setIsCardRevealActive(false);
      }, 950);
    };

    const splashExitAt = (window as Window & { __tfSplashExitAt?: number }).__tfSplashExitAt;
    if (splashExitAt && performance.now() - splashExitAt < 450) {
      startReveal();
    } else {
      window.addEventListener('thumbfeed:splash-exit', startReveal, { once: true });
    }

    return () => {
      window.removeEventListener('thumbfeed:splash-exit', startReveal);
      if (clearTimer !== null) window.clearTimeout(clearTimer);
    };
  }, []);

  // Measure the container, and track the scroll offset without touching layout.
  //
  // Scroll jitter fix:
  // 1. The container offset is cached. Reading getBoundingClientRect() on every
  //    scroll frame forced a synchronous layout of the very tall grid.
  // 2. The rendered window only updates in 120px steps, so a smooth scroll no
  //    longer re-renders the whole grid on every pixel.
  // 3. sessionStorage is written after the scroll stops, not on every frame.
  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;

    let rafId: number | null = null;
    let persistTimer: number | null = null;
    let boundScrollParent: HTMLElement | null = resolveActiveScrollParent(el);
    let containerOffsetTop = 0;

    const readScrollY = (sp: HTMLElement | null) =>
      sp ? sp.scrollTop : (window.scrollY || window.pageYOffset || 0);

    const quantize = (value: number) => Math.round(value / 120) * 120;

    // Full measurement. Runs on mount, resize and resize observer events only.
    const measure = () => {
      rafId = null;
      const sp = boundScrollParent;
      const containerWidth = el.clientWidth;
      const viewportWidth = window.innerWidth;
      const viewportHeight = sp ? sp.clientHeight : window.innerHeight;
      containerOffsetTop =
        el.getBoundingClientRect().top -
        (sp ? sp.getBoundingClientRect().top : 0) +
        readScrollY(sp);
      const relOffset = quantize(containerOffsetTop - readScrollY(sp));

      setMetrics((prev) => {
        const nextWidth = containerWidth > 0 ? containerWidth : prev.containerWidth;
        if (
          prev.containerWidth === nextWidth &&
          prev.viewportWidth === viewportWidth &&
          prev.viewportHeight === viewportHeight &&
          prev.relOffset === relOffset
        ) {
          return prev;
        }
        return { containerWidth: nextWidth, viewportWidth, viewportHeight, relOffset };
      });
    };

    const scheduleMeasure = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measure);
    };

    // Cheap scroll update. No geometry reads, no layout writes.
    const applyScrollOffset = () => {
      rafId = null;
      const relOffset = quantize(containerOffsetTop - readScrollY(boundScrollParent));
      setMetrics((prev) =>
        prev.relOffset === relOffset ? prev : { ...prev, relOffset }
      );
    };

    const scheduleScrollOffset = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(applyScrollOffset);
    };

    const persistScroll = () => {
      persistTimer = null;
      const saved = memoryScrollPositions.get(latestKeyRef.current);
      if (typeof saved !== 'number') return;
      try {
        sessionStorage.setItem(
          `${SCROLL_STORAGE_PREFIX}${latestKeyRef.current}`,
          String(Math.round(saved))
        );
      } catch {}
    };

    const onScroll = () => {
      const y = readScrollY(boundScrollParent);
      memoryScrollPositions.set(latestKeyRef.current, y);
      if (persistTimer === null) {
        persistTimer = window.setTimeout(persistScroll, 220);
      }
      scheduleScrollOffset();
    };

    const bindScrollListener = (sp: HTMLElement | null) => {
      if (sp) {
        sp.addEventListener('scroll', onScroll, { passive: true });
      } else {
        window.addEventListener('scroll', onScroll, { passive: true });
      }
    };

    const unbindScrollListener = (sp: HTMLElement | null) => {
      if (sp) {
        sp.removeEventListener('scroll', onScroll);
      } else {
        window.removeEventListener('scroll', onScroll);
      }
    };

    const onResize = () => {
      const nextScrollParent = resolveActiveScrollParent(el);
      if (nextScrollParent !== boundScrollParent) {
        unbindScrollListener(boundScrollParent);
        boundScrollParent = nextScrollParent;
        bindScrollListener(boundScrollParent);
      }
      scheduleMeasure();
    };

    measure();
    bindScrollListener(boundScrollParent);

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleMeasure) : null;
    ro?.observe(el);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (persistTimer !== null) {
        window.clearTimeout(persistTimer);
        persistScroll();
      }
      ro?.disconnect();
      unbindScrollListener(boundScrollParent);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Restore scroll position when returning to a previously visited view/board/category
  useEffect(() => {
    if (typeof window === 'undefined' || items.length === 0) return;
    if (restoredForKeyRef.current === scrollRestoreKey) return;
    restoredForKeyRef.current = scrollRestoreKey;

    let targetY = memoryScrollPositions.get(scrollRestoreKey);
    if (targetY === undefined) {
      try {
        const raw = sessionStorage.getItem(`${SCROLL_STORAGE_PREFIX}${scrollRestoreKey}`);
        if (raw !== null) {
          const parsed = Number(raw);
          if (Number.isFinite(parsed) && parsed >= 0) targetY = parsed;
        }
      } catch {}
    }

    const sp = resolveActiveScrollParent(containerRef.current);

    if (typeof targetY === 'number' && targetY > 0) {
      const y = targetY;
      window.requestAnimationFrame(() => {
        if (sp) {
          sp.scrollTo({ top: y, behavior: 'auto' });
        } else {
          window.scrollTo({ top: y, behavior: 'auto' });
        }
      });
    } else if (targetY === 0 || targetY === undefined) {
      const currentY = sp ? sp.scrollTop : (window.scrollY || 0);
      if (currentY > 120) {
        if (sp) {
          sp.scrollTo({ top: 0, behavior: 'auto' });
        } else {
          window.scrollTo({ top: 0, behavior: 'auto' });
        }
      }
    }
  }, [scrollRestoreKey, items.length]);

  const activeCols = resolveResponsiveColumns(columns, metrics.viewportWidth);
  const gapPx = metrics.viewportWidth >= 640 ? 20 : 16;

  const isMeasured = metrics.containerWidth > 0;
  const cardWidthPx = isMeasured
    ? Math.max(120, (metrics.containerWidth - gapPx * (activeCols - 1)) / activeCols)
    : 340;

  // Detail cards include p-1.5 (12px horizontal padding + 2px border) + 68px info footer
  const innerMediaWidth = showCardInfo ? Math.max(80, cardWidthPx - 14) : Math.max(80, cardWidthPx - 2);
  const mediaHeight = Math.round((innerMediaWidth * 9) / 16);
  const rowHeight = mediaHeight + 2 + (showCardInfo ? 80 : 0);
  const rowPitch = rowHeight + gapPx;

  const totalRows = Math.ceil(items.length / activeCols);
  const totalHeight = totalRows > 0 ? totalRows * rowPitch - gapPx : 0;

  const { startRow, endRow } = useMemo(() => {
    if (!isMeasured || totalRows === 0) {
      return { startRow: 0, endRow: Math.max(0, Math.min(totalRows - 1, 5)) };
    }
    const relTop = Math.max(0, -metrics.relOffset);
    const relBottom = Math.max(0, metrics.viewportHeight - metrics.relOffset);
    const firstVisible = Math.floor(relTop / rowPitch);
    const lastVisible = Math.floor(relBottom / rowPitch);
    // Two rows of overscan keep tiles ready while the offset is quantized.
    return {
      startRow: Math.max(0, firstVisible - 2),
      endRow: Math.min(totalRows - 1, lastVisible + 2),
    };
  }, [isMeasured, totalRows, metrics.relOffset, metrics.viewportHeight, rowPitch]);

  const visibleRows: number[] = [];
  if (isMeasured) {
    for (let r = startRow; r <= endRow; r++) {
      visibleRows.push(r);
    }
  }

  return (
    <div
      ref={containerRef}
      data-testid="virtualized-gallery-grid"
      className="relative w-full"
      style={isMeasured ? { height: `${totalHeight}px` } : undefined}
    >
      {!isMeasured ? (
        <div className={`grid ${getFallbackGridColsClass(columns)} gap-4 sm:gap-5`}>
          {items.slice(0, 12).map((item, index) => {
            const animateReveal = isCardRevealActive && index < 20;
            return (
              <div
                key={item.id}
                className={animateReveal ? 'tf-card-reveal' : undefined}
                style={
                  animateReveal
                    ? ({ '--tf-card-delay': `${120 + Math.min(index, 15) * 20}ms` } as React.CSSProperties)
                    : undefined
                }
              >
                <ThumbnailCard
                  item={item}
                  index={index}
                  showCardInfo={showCardInfo}
                  cardWidthPx={cardWidthPx}
                  onInspect={onInspect}
                  onDelete={onDelete}
                  collections={collections}
                  onCollectionsChange={onCollectionsChange}
                  isSignedIn={isSignedIn}
                  onSignIn={onSignIn}
                />
              </div>
            );
          })}
        </div>
      ) : (
        visibleRows.map((rowIndex) => {
          const sliceStart = rowIndex * activeCols;
          const rowItems = items.slice(sliceStart, sliceStart + activeCols);
          return (
            <div
              key={rowIndex}
              className="absolute left-0 right-0 grid hover:z-30 focus-within:z-40"
              style={{
                top: `${rowIndex * rowPitch}px`,
                gridTemplateColumns: `repeat(${activeCols}, minmax(0, 1fr))`,
                gap: `${gapPx}px`,
              }}
            >
              {rowItems.map((item, colIdx) => {
                const cardIndex = sliceStart + colIdx;
                const animateReveal = isCardRevealActive && cardIndex < 20;
                return (
                  <div
                    key={item.id}
                    className={animateReveal ? 'tf-card-reveal' : undefined}
                    style={
                      animateReveal
                        ? ({ '--tf-card-delay': `${120 + Math.min(cardIndex, 15) * 20}ms` } as React.CSSProperties)
                        : undefined
                    }
                  >
                    <ThumbnailCard
                      item={item}
                      index={cardIndex}
                      showCardInfo={showCardInfo}
                      cardWidthPx={cardWidthPx}
                      onInspect={onInspect}
                      onDelete={onDelete}
                      collections={collections}
                      onCollectionsChange={onCollectionsChange}
                      isSignedIn={isSignedIn}
                      onSignIn={onSignIn}
                    />
                  </div>
                );
              })}
            </div>
          );
        })
      )}
    </div>
  );
});

VirtualizedGalleryGrid.displayName = 'VirtualizedGalleryGrid';

export default VirtualizedGalleryGrid;
