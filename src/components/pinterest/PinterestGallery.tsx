'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Expand, ImageOff, RefreshCw } from 'lucide-react';
import { PinterestGalleryLayout, PinterestPin } from '../../lib/pinterestTypes';
import { sanitizeSafeImageSrc } from '../../lib/urlSafety';
import {
  isImageLoaded,
  markImageLoaded,
  unmarkImageFailed,
} from '../../lib/imagePreload';

let lastMeasuredContainerWidth = 0;

// Priority-aware image load scheduler so scrolling through 1,500+ pins never opens 50+ simultaneous connections.
const MAX_CONCURRENT_PIN_LOADS = 6;
let activePinLoadCount = 0;
let nextWaiterSeq = 1;
const activePinTokens = new Set<symbol>();
const pinLoadWaiters: Array<{
  token: symbol;
  priority: number;
  seq: number;
  grant: () => void;
}> = [];

// Session-level adaptive proxy preference: if direct i.pinimg.com fails repeatedly while same-origin
// /api/pinterest/media succeeds (e.g. corporate firewall / browser privacy shield), promote proxy first.
let consecutiveDirectPinimgFailures = 0;
let preferProxyForPinterest = false;

function normalizePinimgFastUrl(url?: string | null): string | undefined {
  const safe = sanitizeSafeImageSrc(url);
  if (!safe) return undefined;
  try {
    const parsed = new URL(safe);
    if (
      parsed.hostname.toLowerCase().endsWith('.pinimg.com') &&
      parsed.pathname.includes('/600x/')
    ) {
      return safe.replace('/600x/', '/564x/');
    }
  } catch {}
  return safe;
}

function releasePinLoadSlot(token: symbol) {
  const idx = pinLoadWaiters.findIndex((w) => w.token === token);
  if (idx !== -1) {
    pinLoadWaiters.splice(idx, 1);
  }
  if (activePinTokens.delete(token)) {
    activePinLoadCount = Math.max(0, activePinLoadCount - 1);
  }
  while (activePinLoadCount < MAX_CONCURRENT_PIN_LOADS && pinLoadWaiters.length > 0) {
    // Pick lowest index (top-most visible card) first, then FIFO
    let bestIdx = 0;
    for (let i = 1; i < pinLoadWaiters.length; i++) {
      const a = pinLoadWaiters[i];
      const b = pinLoadWaiters[bestIdx];
      if (a.priority < b.priority || (a.priority === b.priority && a.seq < b.seq)) {
        bestIdx = i;
      }
    }
    const [next] = pinLoadWaiters.splice(bestIdx, 1);
    if (!next) break;
    activePinTokens.add(next.token);
    activePinLoadCount++;
    next.grant();
  }
}

function requestPinLoadSlot(priority: number, onGrant: () => void): () => void {
  const token = Symbol('pin-load');
  if (activePinLoadCount < MAX_CONCURRENT_PIN_LOADS) {
    activePinTokens.add(token);
    activePinLoadCount++;
    onGrant();
  } else {
    pinLoadWaiters.push({
      token,
      priority,
      seq: nextWaiterSeq++,
      grant: onGrant,
    });
  }
  return () => releasePinLoadSlot(token);
}

const emptySubscribe = () => () => {};

function useIsClient(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );
}

interface PinterestGalleryProps {
  pins: PinterestPin[];
  columns: number;
  layout: PinterestGalleryLayout;
  onInspectPin: (pin: PinterestPin) => void;
  scrollRestoreKey: string;
  selectable?: boolean;
  selectionMode?: boolean;
  selectedPinIds?: Set<string>;
  onToggleSelectPin?: (pin: PinterestPin, opts?: { shiftKey?: boolean }) => void;
}

function resolveResponsiveColumns(targetColumns: number, viewportWidth: number): number {
  if (viewportWidth < 640) {
    return targetColumns >= 4 ? 2 : 1;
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

function resolveScrollParent(el: HTMLElement | null): HTMLElement | null {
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

interface PinCardProps {
  pin: PinterestPin;
  layout: PinterestGalleryLayout;
  index: number;
  onInspect: (pin: PinterestPin) => void;
  selectable?: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onToggleSelect?: (pin: PinterestPin, opts?: { shiftKey?: boolean }) => void;
}

const PinterestPinCard = React.memo<PinCardProps>(
  ({
    pin,
    layout,
    index,
    onInspect,
    selectable = false,
    selectionMode = false,
    isSelected = false,
    onToggleSelect,
  }) => {
    const {
      imageMediumUrl,
      imageLargeUrl,
      imageSmallUrl,
      imageOriginalUrl,
      proxyMediumUrl,
      proxyOriginalUrl,
    } = pin;

    const candidateUrls = useMemo(() => {
      const fastMed = normalizePinimgFastUrl(imageMediumUrl);
      const rawMed = sanitizeSafeImageSrc(imageMediumUrl);
      const rawLarge = sanitizeSafeImageSrc(imageLargeUrl);
      const rawSmall = sanitizeSafeImageSrc(imageSmallUrl);
      const rawOrig = sanitizeSafeImageSrc(imageOriginalUrl);
      const safeProxyMed = sanitizeSafeImageSrc(proxyMediumUrl);
      const safeProxyOrig = sanitizeSafeImageSrc(proxyOriginalUrl);

      const orderedRaw = preferProxyForPinterest
        ? [safeProxyMed, safeProxyOrig, fastMed, rawLarge, rawSmall, rawOrig, rawMed]
        : [fastMed, rawLarge, rawSmall, rawOrig, rawMed, safeProxyMed, safeProxyOrig];

      const deduped: string[] = [];
      const seen = new Set<string>();
      for (const candidate of orderedRaw) {
        if (candidate && !seen.has(candidate)) {
          seen.add(candidate);
          deduped.push(candidate);
        }
      }
      return deduped;
    }, [
      imageMediumUrl,
      imageLargeUrl,
      imageSmallUrl,
      imageOriginalUrl,
      proxyMediumUrl,
      proxyOriginalUrl,
    ]);

    const directKey = [imageMediumUrl, imageLargeUrl, imageSmallUrl, imageOriginalUrl]
      .filter(Boolean)
      .join('|');
    const proxyKey = [proxyMediumUrl, proxyOriginalUrl].filter(Boolean).join('|');

    const [candidateIdx, setCandidateIdx] = useState(0);
    const [retryEpoch, setRetryEpoch] = useState(0);
    const currentSrc = candidateUrls[candidateIdx] || '';
    const alreadyCached = isImageLoaded(currentSrc);
    const [loaded, setLoaded] = useState<boolean>(alreadyCached);
    const [failed, setFailed] = useState(candidateUrls.length === 0);
    const [slotGranted, setSlotGranted] = useState<boolean>(alreadyCached);
    const imgRef = useRef<HTMLImageElement>(null);
    const loadedRef = useRef(loaded);
    const failedRef = useRef(failed);
    const releaseSlotRef = useRef<(() => void) | null>(null);
    loadedRef.current = loaded;
    failedRef.current = failed;

    // Reset only when pin identity or direct CDN URLs actually change (preserve loaded cards when proxy tokens rotate)
    useEffect(() => {
      setCandidateIdx(0);
      const first = candidateUrls[0] || '';
      const cached = isImageLoaded(first);
      setLoaded(cached);
      setFailed(candidateUrls.length === 0);
      setSlotGranted(cached);
    }, [pin.id, directKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // If background refresh delivers fresh proxy signatures while a card had failed earlier, auto-retry once cleanly
    useEffect(() => {
      if (failedRef.current && proxyKey) {
        setCandidateIdx(0);
        const first = candidateUrls[0] || '';
        setLoaded(isImageLoaded(first));
        setFailed(candidateUrls.length === 0);
        setSlotGranted(isImageLoaded(first));
        setRetryEpoch((n) => n + 1);
      }
    }, [proxyKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Acquire concurrency slot before starting uncached network image fetch
    useEffect(() => {
      if (!currentSrc || loaded || failed) {
        releaseSlotRef.current?.();
        releaseSlotRef.current = null;
        return;
      }
      if (isImageLoaded(currentSrc)) {
        setLoaded(true);
        setSlotGranted(true);
        return;
      }

      let active = true;
      setSlotGranted(false);
      const release = requestPinLoadSlot(index, () => {
        if (active) setSlotGranted(true);
      });
      releaseSlotRef.current = release;

      return () => {
        active = false;
        release();
        if (releaseSlotRef.current === release) {
          releaseSlotRef.current = null;
        }
      };
    }, [currentSrc, loaded, failed, index, retryEpoch]);

    // Handle images decoded synchronously from cache before onLoad fired
    useEffect(() => {
      if (!slotGranted || !currentSrc) return;
      const el = imgRef.current;
      if (el && el.complete && el.naturalWidth > 1 && el.naturalHeight > 1) {
        markImageLoaded(currentSrc);
        setLoaded(true);
        releaseSlotRef.current?.();
        releaseSlotRef.current = null;
      }
    }, [slotGranted, currentSrc]);

    const advanceCandidate = useCallback(() => {
      const isDirectPinimg = currentSrc.includes('.pinimg.com');
      if (isDirectPinimg) {
        consecutiveDirectPinimgFailures++;
        if (consecutiveDirectPinimgFailures >= 8) {
          preferProxyForPinterest = true;
        }
      }
      releaseSlotRef.current?.();
      releaseSlotRef.current = null;

      setCandidateIdx((prevIdx) => {
        const nextIdx = prevIdx + 1;
        if (nextIdx < candidateUrls.length) {
          const nextUrl = candidateUrls[nextIdx];
          setLoaded(isImageLoaded(nextUrl));
          setSlotGranted(isImageLoaded(nextUrl));
          return nextIdx;
        }
        setFailed(true);
        return prevIdx;
      });
    }, [currentSrc, candidateUrls]);

    // Watchdog runs ONLY after the card holds an active load slot (never penalizing queued cards)
    useEffect(() => {
      if (!slotGranted || !currentSrc || loaded || failed) return;
      const timer = window.setTimeout(() => {
        advanceCandidate();
      }, 10000);
      return () => window.clearTimeout(timer);
    }, [slotGranted, currentSrc, loaded, failed, advanceCandidate]);

    const handleManualRetry = (e: React.MouseEvent) => {
      e.stopPropagation();
      for (const u of candidateUrls) unmarkImageFailed(u);
      setFailed(false);
      setLoaded(false);
      setCandidateIdx(0);
      setSlotGranted(false);
      setRetryEpoch((n) => n + 1);
    };

    const titleLabel = pin.title?.trim() || 'Pinterest Pin';
    const boardBadge = pin.boardNames?.[0];
    const dominantBg =
      pin.dominantColor && /^#[0-9a-f]{3,8}$/i.test(pin.dominantColor)
        ? `${pin.dominantColor}24`
        : undefined;

    const handleCardClick = (e: React.MouseEvent) => {
      if (selectable && selectionMode && onToggleSelect) {
        onToggleSelect(pin, { shiftKey: e.shiftKey });
        return;
      }
      onInspect(pin);
    };

    const shouldRenderImg = !failed && Boolean(currentSrc) && (loaded || slotGranted);

    return (
      <div
        role="button"
        tabIndex={0}
        aria-label={
          selectable && selectionMode
            ? `${isSelected ? 'Deselect' : 'Select'} ${titleLabel}`
            : `Open ${titleLabel}`
        }
        aria-pressed={selectable && selectionMode ? isSelected : undefined}
        onClick={handleCardClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            if (selectable && selectionMode && onToggleSelect) {
              onToggleSelect(pin, { shiftKey: e.shiftKey });
            } else {
              onInspect(pin);
            }
          }
        }}
        className={`group relative w-full h-full cursor-pointer select-none rounded-[14px] glass-card overflow-hidden hover:-translate-y-0.5 active:scale-[0.99] transition-all ${
          layout === 'grid' ? 'flex flex-col' : ''
        } ${isSelected ? 'ring-2 ring-white shadow-[0_0_0_1px_rgba(255,255,255,0.45)]' : ''}`}
      >
        <div
          className={`relative w-full overflow-hidden bg-black/50 ${
            layout === 'grid' ? 'aspect-[4/5]' : 'h-full'
          }`}
          style={dominantBg ? { backgroundColor: dominantBg } : undefined}
        >
          {!failed && !loaded && currentSrc && (
            <div aria-hidden="true" className="absolute inset-0 skeleton pointer-events-none" />
          )}

          {shouldRenderImg ? (
            /* eslint-disable-next-line @next/next/no-img-element */
            <img
              ref={imgRef}
              key={`${currentSrc}:${retryEpoch}`}
              src={currentSrc}
              alt={titleLabel}
              referrerPolicy="no-referrer"
              loading={index < 8 ? 'eager' : 'lazy'}
              fetchPriority={index < 6 ? 'high' : 'auto'}
              decoding="async"
              onLoad={(e) => {
                const img = e.currentTarget;
                if (img.naturalWidth <= 1 && img.naturalHeight <= 1) {
                  advanceCandidate();
                  return;
                }
                if (currentSrc.includes('.pinimg.com')) {
                  consecutiveDirectPinimgFailures = 0;
                  preferProxyForPinterest = false;
                }
                markImageLoaded(currentSrc);
                setLoaded(true);
                releaseSlotRef.current?.();
                releaseSlotRef.current = null;
              }}
              onError={advanceCandidate}
              className={`block w-full h-full ${
                layout === 'grid' ? 'object-cover object-center' : 'object-cover'
              } transition-[transform,opacity] duration-200 ease-out group-hover:scale-[1.02] ${
                loaded ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ) : failed ? (
            <div className="flex h-full min-h-[160px] w-full flex-col items-center justify-center gap-2 bg-[#090a0d] text-white/35 px-3 text-center">
              <ImageOff className="h-5 w-5" />
              <span className="text-[10px] font-medium text-white/40">Preview unavailable</span>
              <button
                type="button"
                onClick={handleManualRetry}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-[7px] bg-white/[0.08] hover:bg-white/[0.15] border border-white/15 text-[10px] font-medium text-white/80 hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                <span>Retry</span>
              </button>
            </div>
          ) : null}

          {isSelected && (
            <div className="absolute inset-0 bg-white/[0.12] pointer-events-none" />
          )}

          {/* Subtle bottom gradient + hover title/board overlay */}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/10 to-transparent opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none" />

          {/* Selection Checkbox (top-left) */}
          {selectable && onToggleSelect && (
            <button
              type="button"
              aria-label={isSelected ? `Deselect ${titleLabel}` : `Select ${titleLabel}`}
              aria-pressed={isSelected}
              onClick={(e) => {
                e.stopPropagation();
                onToggleSelect(pin, { shiftKey: e.shiftKey });
              }}
              className={`absolute top-2 left-2 z-10 w-6 h-6 rounded-[7px] border flex items-center justify-center transition-all cursor-pointer ${
                isSelected
                  ? 'bg-white text-black border-white opacity-100 shadow-md'
                  : selectionMode
                    ? 'bg-black/75 text-transparent border-white/40 hover:border-white opacity-100'
                    : 'bg-black/70 text-transparent border-white/30 hover:border-white opacity-0 group-hover:opacity-100 focus:opacity-100'
              }`}
            >
              <Check className="w-3.5 h-3.5 stroke-[2.75]" />
            </button>
          )}

          {/* Quick inspect button while in selection mode */}
          {selectable && selectionMode && (
            <button
              type="button"
              title="Preview Pin"
              aria-label={`Preview ${titleLabel}`}
              onClick={(e) => {
                e.stopPropagation();
                onInspect(pin);
              }}
              className="absolute top-2 right-2 z-10 w-6 h-6 rounded-[7px] bg-black/75 border border-white/25 text-white/80 hover:text-white hover:border-white/50 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity cursor-pointer"
            >
              <Expand className="w-3 h-3" />
            </button>
          )}

          {(pin.title || boardBadge) && (
            <div className="absolute inset-x-0 bottom-0 p-2.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 pointer-events-none flex flex-col gap-1">
              {pin.title && (
                <p className="text-[11.5px] font-medium text-white line-clamp-2 leading-snug drop-shadow-sm">
                  {pin.title}
                </p>
              )}
              {boardBadge && (
                <span className="self-start px-1.5 py-0.5 rounded-[5px] bg-black/75 border border-white/15 text-[9.5px] font-medium text-white/85 truncate max-w-full">
                  {boardBadge}
                </span>
              )}
            </div>
          )}
        </div>
      </div>
    );
  }
);

PinterestPinCard.displayName = 'PinterestPinCard';

export const PinterestGallery: React.FC<PinterestGalleryProps> = React.memo(({
  pins,
  columns,
  layout,
  onInspectPin,
  scrollRestoreKey,
  selectable = false,
  selectionMode = false,
  selectedPinIds,
  onToggleSelectPin,
}) => {
  const isClient = useIsClient();
  const containerRef = useRef<HTMLDivElement>(null);
  const [metrics, setMetrics] = useState(() => ({
    containerWidth: isClient ? lastMeasuredContainerWidth : 0,
    viewportWidth: isClient ? window.innerWidth : 1280,
    viewportHeight: isClient ? window.innerHeight : 800,
    scrollTop: 0,
    containerOffsetTop: 0,
  }));

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || typeof window === 'undefined') return;

    let rafId: number | null = null;
    let boundScrollParent = resolveScrollParent(el);
    // Cached container offset. A getBoundingClientRect() read on every scroll
    // frame forces layout on the whole masonry stage and makes scrolling jitter.
    let containerOffsetTop = 0;

    const readScrollTop = (sp: HTMLElement | null) =>
      sp ? sp.scrollTop : window.scrollY || 0;

    const quantize = (value: number) => Math.round(value / 200) * 200;

    // Full measurement. Runs on mount, resize and resize observer events only.
    const measure = () => {
      rafId = null;
      const sp = boundScrollParent;
      const measuredWidth = el.clientWidth;
      if (measuredWidth > 0) {
        lastMeasuredContainerWidth = measuredWidth;
      }
      const viewportWidth = window.innerWidth;
      const viewportHeight = sp ? sp.clientHeight : window.innerHeight;
      const scrollTop = readScrollTop(sp);
      containerOffsetTop =
        el.getBoundingClientRect().top -
        (sp ? sp.getBoundingClientRect().top : 0) +
        scrollTop;
      const relOffset = quantize(containerOffsetTop - scrollTop);

      setMetrics((prev) => {
        const nextWidth = measuredWidth > 0 ? measuredWidth : prev.containerWidth;
        if (
          prev.containerWidth === nextWidth &&
          prev.viewportWidth === viewportWidth &&
          prev.viewportHeight === viewportHeight &&
          prev.containerOffsetTop === relOffset
        ) {
          return prev;
        }
        return {
          containerWidth: nextWidth,
          viewportWidth,
          viewportHeight,
          scrollTop,
          containerOffsetTop: relOffset,
        };
      });
    };

    const schedule = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(measure);
    };

    // Scroll path: no geometry reads, only a quantized offset update.
    const onScroll = () => {
      const relOffset = quantize(containerOffsetTop - readScrollTop(boundScrollParent));
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setMetrics((prev) =>
          prev.containerOffsetTop === relOffset ? prev : { ...prev, containerOffsetTop: relOffset }
        );
      });
    };

    const onResize = () => {
      const nextSp = resolveScrollParent(el);
      if (nextSp !== boundScrollParent) {
        if (boundScrollParent) boundScrollParent.removeEventListener('scroll', onScroll);
        else window.removeEventListener('scroll', onScroll);
        boundScrollParent = nextSp;
        if (boundScrollParent) boundScrollParent.addEventListener('scroll', onScroll, { passive: true });
        else window.addEventListener('scroll', onScroll, { passive: true });
      }
      schedule();
    };

    measure();
    if (boundScrollParent) {
      boundScrollParent.addEventListener('scroll', onScroll, { passive: true });
    } else {
      window.addEventListener('scroll', onScroll, { passive: true });
    }

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(schedule) : null;
    ro?.observe(el);
    window.addEventListener('resize', onResize, { passive: true });

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      if (boundScrollParent) boundScrollParent.removeEventListener('scroll', onScroll);
      else window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onResize);
    };
  }, [scrollRestoreKey]);

  const activeCols = resolveResponsiveColumns(columns, metrics.viewportWidth);
  const gapPx = metrics.viewportWidth >= 640 ? 18 : 14;
  const isMeasured = metrics.containerWidth > 0;
  const colWidth = isMeasured
    ? Math.max(110, (metrics.containerWidth - gapPx * (activeCols - 1)) / activeCols)
    : 260;

  // Virtualized Layout Calculation:
  // Supports 1,500–10,000+ Pins with smooth 60fps scrolling and zero layout shift.
  const layoutGeometry = useMemo(() => {
    if (!isMeasured || pins.length === 0) {
      return {
        totalHeight: 0,
        placed: [] as Array<{ pin: PinterestPin; x: number; y: number; w: number; h: number; idx: number }>,
      };
    }

    if (layout === 'grid') {
      const cardHeight = Math.round(colWidth * 1.25); // crisp 4:5 vertical-friendly frame
      const rowPitch = cardHeight + gapPx;
      const totalRows = Math.ceil(pins.length / activeCols);
      const totalHeight = totalRows > 0 ? totalRows * rowPitch - gapPx : 0;
      const placed = pins.map((pin, idx) => {
        const row = Math.floor(idx / activeCols);
        const col = idx % activeCols;
        return {
          pin,
          x: col * (colWidth + gapPx),
          y: row * rowPitch,
          w: colWidth,
          h: cardHeight,
          idx,
        };
      });
      return { totalHeight, placed };
    }

    // Shortest-column Masonry placement preserving natural aspect ratios
    const colHeights = new Array<number>(activeCols).fill(0);
    const placed: Array<{ pin: PinterestPin; x: number; y: number; w: number; h: number; idx: number }> =
      new Array(pins.length);

    for (let i = 0; i < pins.length; i++) {
      const pin = pins[i];
      let shortestCol = 0;
      for (let c = 1; c < activeCols; c++) {
        if (colHeights[c] < colHeights[shortestCol]) {
          shortestCol = c;
        }
      }

      const ratio =
        pin.width && pin.height && pin.width > 0 && pin.height > 0
          ? pin.height / pin.width
          : 1.45;
      // Preserve true proportions while preventing extreme malformed multi-thousand-px slivers
      const clampedRatio = Math.min(3.0, Math.max(0.45, ratio));
      const h = Math.round(colWidth * clampedRatio);
      const x = shortestCol * (colWidth + gapPx);
      const y = colHeights[shortestCol];

      placed[i] = { pin, x, y, w: colWidth, h, idx: i };
      colHeights[shortestCol] = y + h + gapPx;
    }

    const maxH = Math.max(...colHeights, 0);
    return {
      totalHeight: maxH > gapPx ? maxH - gapPx : maxH,
      placed,
    };
  }, [isMeasured, pins, layout, colWidth, gapPx, activeCols]);

  const visiblePlaced = useMemo(() => {
    if (!isMeasured) return [];
    // 300px overscan keeps pins mounted while the tracked offset is quantized.
    const relTop = Math.max(0, -metrics.containerOffsetTop) - 300;
    const relBottom = Math.max(0, metrics.viewportHeight - metrics.containerOffsetTop) + 300;
    return layoutGeometry.placed.filter(
      (item) => item.y + item.h >= relTop && item.y <= relBottom
    );
  }, [isMeasured, layoutGeometry.placed, metrics.containerOffsetTop, metrics.viewportHeight]);

  // Single persistent containerRef wrapper ensures ResizeObserver and scroll listeners never detach
  // when switching from initial unmeasured fallback grid to the measured virtualized stage.
  return (
    <div
      ref={containerRef}
      data-testid="pinterest-gallery-stage"
      className="relative w-full"
      style={isMeasured ? { height: `${layoutGeometry.totalHeight}px` } : undefined}
    >
      {!isMeasured ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {pins.slice(0, 12).map((pin, idx) => (
            <div key={pin.id} className="aspect-[4/5]">
              <PinterestPinCard
                pin={pin}
                layout="grid"
                index={idx}
                onInspect={onInspectPin}
                selectable={selectable}
                selectionMode={selectionMode}
                isSelected={Boolean(selectedPinIds?.has(pin.id))}
                onToggleSelect={onToggleSelectPin}
              />
            </div>
          ))}
        </div>
      ) : (
        visiblePlaced.map(({ pin, x, y, w, h, idx }) => (
          <div
            key={pin.id}
            style={{
              position: 'absolute',
              left: `${x}px`,
              top: `${y}px`,
              width: `${w}px`,
              height: `${h}px`,
            }}
          >
            <PinterestPinCard
              pin={pin}
              layout={layout}
              index={idx}
              onInspect={onInspectPin}
              selectable={selectable}
              selectionMode={selectionMode}
              isSelected={Boolean(selectedPinIds?.has(pin.id))}
              onToggleSelect={onToggleSelectPin}
            />
          </div>
        ))
      )}
    </div>
  );
});

PinterestGallery.displayName = 'PinterestGallery';

export default PinterestGallery;
