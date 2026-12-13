'use client';

import type { ThumbnailItem } from './types';
import { sanitizeSafeImageSrc } from './urlSafety';

const MAX_LOADED_CACHE = 400;

const loadedUrls = new Set<string>();
const failedUrls = new Set<string>();

export function isImageLoaded(url?: string): boolean {
  if (!url) return false;
  return loadedUrls.has(url);
}

export function markImageLoaded(url?: string): void {
  if (!url) return;
  if (loadedUrls.has(url)) {
    loadedUrls.delete(url);
    loadedUrls.add(url);
    return;
  }
  if (loadedUrls.size >= MAX_LOADED_CACHE) {
    const oldest = loadedUrls.values().next().value;
    if (oldest !== undefined) loadedUrls.delete(oldest);
  }
  loadedUrls.add(url);
  failedUrls.delete(url);
}

export function isImageFailed(url?: string): boolean {
  if (!url) return false;
  return failedUrls.has(url);
}

export function markImageFailed(url?: string): void {
  if (!url) return;
  if (failedUrls.size >= 300) {
    const oldest = failedUrls.values().next().value;
    if (oldest !== undefined) failedUrls.delete(oldest);
  }
  failedUrls.add(url);
}

export function unmarkImageFailed(url?: string): void {
  if (!url) return;
  failedUrls.delete(url);
}

/**
 * Selects the optimal responsive image URL for a gallery card based on its rendered CSS width
 * and device pixel ratio, while keeping full-resolution `item.imageUrl` intact for modals & downloads.
 */
export function getResponsiveCardImageUrl(
  item: ThumbnailItem,
  cardCssWidth = 340,
  dpr = 1
): string {
  const safeFull = sanitizeSafeImageSrc(item.imageUrl) || '';
  const safeSmall = sanitizeSafeImageSrc(item.thumbSmallUrl) || '';

  const fallback = safeSmall || safeFull;
  if (!fallback) return '';

  // Keep animated GIFs and non-/api/media external hosts untouched
  const baseForApi = safeFull.startsWith('/api/media/') ? safeFull : safeSmall;
  if (!baseForApi.startsWith('/api/media/') || baseForApi.toLowerCase().endsWith('.gif')) {
    return fallback;
  }

  const effectiveDpr = Math.min(Math.max(1, dpr || 1), 2);
  const targetPx = Math.round(cardCssWidth * effectiveDpr);
  const bucket: 400 | 640 | 800 =
    targetPx <= 420 ? 400 : targetPx <= 680 ? 640 : 800;

  // If 400px fits the slot and a pre-generated small/*.webp exists, serve it directly (zero server transform)
  if (bucket === 400 && safeSmall.startsWith('/api/media/small/')) {
    return safeSmall;
  }

  // Otherwise request the crisp resized WebP variant from the original /api/media/... key
  const sourcePath = safeFull.startsWith('/api/media/')
    ? safeFull.split('?')[0]
    : baseForApi.split('?')[0];

  if (sourcePath.startsWith('/api/media/small/')) {
    return sourcePath;
  }

  return `${sourcePath}?w=${bucket}&fmt=webp`;
}

// Background prefetching intentionally disabled to minimize browser network and memory load.
export function prefetchCardImages(_urls: string[]): void {
  void _urls;
}

export function prefetchFullResImage(_url?: string): void {
  void _url;
}
