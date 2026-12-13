'use client';

import { useCallback, useEffect } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ThumbnailItem } from './types';
import type { ColorLibraryEntry } from '../components/FilterPillBar';
import { getStoredThumbnails } from './storage';
import {
  clearGalleryClientCache,
  readClientCache,
  writeClientCache,
} from './galleryClientCache';

export const GALLERY_PAGE_SIZE = 36;
const DEFAULT_EXPLORE_SEED = 882391;

export interface GalleryPage {
  items: ThumbnailItem[];
  total: number;
  page: number;
  pageSize: number;
  nextCursor?: number | null;
}

export interface GalleryFacets {
  nicheCounts: Record<string, number>;
  colorLibrary: ColorLibraryEntry[];
  total: number;
}

export interface GalleryKey {
  section: 'thumbnails' | 'posters';
  search: string;
  niche: string;
  styles: string[];
  colors: string[];
  sort: string;
  seed: number;
}

let bypassHttpCacheUntil = 0;

function isDefaultExplorePage0(key: GalleryKey, page: number): boolean {
  return (
    page === 0 &&
    !key.search &&
    key.niche === 'All' &&
    key.styles.length === 0 &&
    key.colors.length === 0 &&
    key.sort === 'random' &&
    key.seed === DEFAULT_EXPLORE_SEED
  );
}

function buildParams(key: GalleryKey, page: number): string {
  const params = new URLSearchParams({
    section: key.section,
    search: key.search,
    niche: key.niche,
    styles: key.styles.join(','),
    colors: key.colors.join(','),
    sort: key.sort,
    seed: String(key.seed),
    page: String(page),
  });
  return params.toString();
}

async function fetchGalleryPage(
  key: GalleryKey,
  page: number,
  signal?: AbortSignal
): Promise<GalleryPage> {
  const shouldBypassHttpCache = Date.now() < bypassHttpCacheUntil;
  try {
    const res = await fetch(`/api/gallery?${buildParams(key, page)}`, {
      signal,
      cache: shouldBypassHttpCache ? 'no-store' : 'default',
    });
    if (!res.ok) throw new Error(`Gallery request failed: ${res.status}`);
    const data: GalleryPage = await res.json();
    if ((!data.items || data.items.length === 0) && typeof window !== 'undefined') {
      const local = getStoredThumbnails();
      if (local && local.length > 0) {
        let filtered = local;
        if (key.niche && key.niche !== 'All') {
          filtered = filtered.filter((item) => item.niche === key.niche || item.tags?.includes(key.niche));
        }
        if (key.search) {
          const s = key.search.toLowerCase();
          filtered = filtered.filter(
            (item) => item.title?.toLowerCase().includes(s) || item.creator?.toLowerCase().includes(s)
          );
        }
        return {
          items: filtered,
          total: filtered.length,
          page: 0,
          pageSize: GALLERY_PAGE_SIZE,
        };
      }
    }

    if (isDefaultExplorePage0(key, page) && data.items?.length > 0) {
      writeClientCache(`gallery:${key.section}:default:p0`, data).catch(() => {});
    }

    return data;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    if (typeof window !== 'undefined') {
      const local = getStoredThumbnails();
      return {
        items: local,
        total: local.length,
        page: 0,
        pageSize: GALLERY_PAGE_SIZE,
      };
    }
    return { items: [], total: 0, page: 0, pageSize: GALLERY_PAGE_SIZE };
  }
}

async function fetchFacets(section: 'thumbnails' | 'posters', signal?: AbortSignal): Promise<GalleryFacets> {
  const shouldBypassHttpCache = Date.now() < bypassHttpCacheUntil;
  const res = await fetch(`/api/gallery/facets?section=${section}`, {
    signal,
    cache: shouldBypassHttpCache ? 'no-store' : 'default',
  });
  if (!res.ok) throw new Error(`Facets request failed: ${res.status}`);
  const data: GalleryFacets = await res.json();
  writeClientCache(`facets:${section}`, data).catch(() => {});
  return data;
}

/**
 * The gallery's server state.
 * Supports request cancellation via AbortSignal, warm IndexedDB hydration for instant
 * repeat startup, and page prefetching as users scroll near the bottom.
 */
export function useGallery(key: GalleryKey) {
  const queryClient = useQueryClient();

  const isDefaultExplore = isDefaultExplorePage0(key, 0);

  // Instant stale-while-revalidate seed for default Explore on repeat visits
  useEffect(() => {
    if (!isDefaultExplore) return;
    let cancelled = false;
    readClientCache<GalleryPage>(`gallery:${key.section}:default:p0`).then((cached) => {
      if (cancelled || !cached || !cached.items?.length) return;
      const existing = queryClient.getQueryData(['gallery', key]);
      if (!existing) {
        queryClient.setQueryData(['gallery', key], {
          pages: [cached],
          pageParams: [0],
        });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [isDefaultExplore, key, queryClient]);

  return useInfiniteQuery({
    queryKey: ['gallery', key],
    queryFn: ({ pageParam = 0, signal }) => fetchGalleryPage(key, pageParam, signal),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => {
      const loaded = (lastPage.page + 1) * lastPage.pageSize;
      return loaded < lastPage.total ? lastPage.page + 1 : undefined;
    },
    staleTime: 5 * 60 * 1000,
    gcTime: 15 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 2,
  });
}

export function useGalleryFacets(section: 'thumbnails' | 'posters') {
  const queryClient = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    readClientCache<GalleryFacets>(`facets:${section}`).then((cached) => {
      if (cancelled || !cached) return;
      const existing = queryClient.getQueryData(['gallery-facets', section]);
      if (!existing) {
        queryClient.setQueryData(['gallery-facets', section], cached);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [section, queryClient]);

  return useQuery({
    queryKey: ['gallery-facets', section],
    queryFn: ({ signal }) => fetchFacets(section, signal),
    staleTime: 10 * 60 * 1000,
    gcTime: 30 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    retry: 1,
  });
}

async function fetchBoardItems(
  boardId: string | null | undefined,
  thumbnailIds: string[],
  signal?: AbortSignal
): Promise<ThumbnailItem[]> {
  if (!boardId && thumbnailIds.length === 0) return [];
  const { getFirebaseIdToken } = await import('./firebase');
  const token = await getFirebaseIdToken();
  if (!token) return [];

  const res = await fetch('/api/boards/items', {
    method: 'POST',
    signal,
    cache: 'no-store',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      ...(boardId ? { boardId } : {}),
      thumbnailIds: thumbnailIds.slice(0, 2000),
    }),
  });
  if (!res.ok) throw new Error(`Board items request failed: ${res.status}`);
  const data = (await res.json()) as { items?: ThumbnailItem[] };
  return Array.isArray(data.items) ? data.items : [];
}

export function useBoardItems(
  boardId: string | null | undefined,
  thumbnailIds: string[],
  enabled: boolean
) {
  const idsSignature = thumbnailIds.join(',');
  return useQuery({
    queryKey: ['board-items', boardId || '', idsSignature],
    queryFn: ({ signal }) => fetchBoardItems(boardId, thumbnailIds, signal),
    enabled: Boolean(enabled && (boardId || thumbnailIds.length > 0)),
    staleTime: 2 * 60 * 1000,
    gcTime: 10 * 60 * 1000,
    refetchOnWindowFocus: false,
    retry: 1,
  });
}

/** Drop every cached gallery page and bypass short HTTP cache briefly after mutations. */
export function useInvalidateGallery() {
  const queryClient = useQueryClient();
  return useCallback(() => {
    bypassHttpCacheUntil = Date.now() + 20_000;
    clearGalleryClientCache().catch(() => {});
    queryClient.invalidateQueries({ queryKey: ['gallery'] });
    queryClient.invalidateQueries({ queryKey: ['gallery-facets'] });
    queryClient.invalidateQueries({ queryKey: ['board-items'] });
  }, [queryClient]);
}
