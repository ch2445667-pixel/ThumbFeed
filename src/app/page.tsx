'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import dynamic from 'next/dynamic';
import { AppSidebar } from '../components/AppSidebar';
import { AppHeader } from '../components/AppHeader';
import { VirtualizedGalleryGrid } from '../components/VirtualizedGalleryGrid';
import { ThumbnailItem, FilterState, CollectionBoard } from '../lib/types';
import { useAuth } from '../lib/authContext';
import {
  saveStoredThumbnail,
  saveStoredThumbnails,
  deleteStoredThumbnailPermanently,
  updateStoredThumbnail,
  getStoredCollections,
  saveCollection,
  deleteCollection,
  toggleThumbnailInCollection,
  syncBoardsFromServer,
  syncBoardsToServer,
  clearLocalUserCollections,
} from '../lib/storage';
import {
  getAllCategories,
  addCategory,
  removeCategory,
  subscribeCategories,
  syncCategoriesFromServer,
} from '../lib/categories';
import { useBoardItems, useGallery, useGalleryFacets, useInvalidateGallery } from '../lib/useGallery';
import { extractItemFingerprint } from '../lib/thumbnailDedupe';
import { formatShortViews } from '../lib/formatViews';
import { updateCachedYouTubeDetail } from '../lib/youtubeMetadataCache';
import { doesThumbnailMatchSearch } from '../lib/searchMatch';
import {
  getResponsiveCardImageUrl,
  isImageLoaded,
  markImageLoaded,
} from '../lib/imagePreload';
import { useQueryClient } from '@tanstack/react-query';
import { Compass, X, Plus } from 'lucide-react';

// Lazy-load heavy interactive modals/drawers out of the initial client bundle
const MoodboardDrawer = dynamic(
  () => import('../components/MoodboardDrawer').then((m) => m.MoodboardDrawer),
  { ssr: false }
);
const AddModal = dynamic(
  () => import('../components/AddModal').then((m) => m.AddModal),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 backdrop-blur-md text-white"
      >
        <div className="px-5 py-3.5 rounded-[14px] glass-modal flex items-center gap-3 text-xs font-medium shadow-2xl">
          <span className="w-4 h-4 rounded-full border-2 border-white/30 border-t-white animate-spin" />
          <span>Opening thumbnail mover…</span>
        </div>
      </div>
    ),
  }
);
const ThumbnailModal = dynamic(
  () => import('../components/ThumbnailModal').then((m) => m.ThumbnailModal),
  { ssr: false }
);
const DeleteConfirmModal = dynamic(
  () => import('../components/DeleteConfirmModal').then((m) => m.DeleteConfirmModal),
  { ssr: false }
);
const PinterestWorkspace = dynamic(
  () => import('../components/pinterest/PinterestWorkspace').then((m) => m.PinterestWorkspace),
  { ssr: false }
);
import { usePinterest } from '../lib/usePinterest';
import type { PinterestPin } from '../lib/pinterestTypes';
import type { BatchExtractedItem } from '../components/AddModal';

const DEFAULT_SHUFFLE_SEED = 882391;

function collectPublicPinimgCandidates(pin: PinterestPin): string[] {
  const raw = [
    pin.imageLargeUrl,
    pin.imageOriginalUrl,
    pin.imageMediumUrl,
    pin.imageSmallUrl,
  ];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const candidate of raw) {
    if (!candidate || typeof candidate !== 'string') continue;
    try {
      const parsed = new URL(candidate.trim());
      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        parsed.hostname.toLowerCase().endsWith('.pinimg.com')
      ) {
        const normalized = parsed.toString();
        if (!seen.has(normalized)) {
          seen.add(normalized);
          out.push(normalized);
        }
      }
    } catch {}
  }
  return out;
}

function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export default function HomePage() {
  const { user, isAdmin, getIdToken, loading: authLoading, signIn } = useAuth();
  const invalidateGallery = useInvalidateGallery();

  // Navigation & View State
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isMobileSidebarOpen, setIsMobileSidebarOpen] = useState(false);
  const [columns, setColumns] = useState<number>(4);
  const [showCardInfo, setShowCardInfo] = useState<boolean>(false);
  const [shuffleSeed, setShuffleSeed] = useState<number>(DEFAULT_SHUFFLE_SEED);

  // Modals & Panels State
  const [activeSection, setActiveSection] = useState<'thumbnail' | 'pinterest'>('thumbnail');
  const [isPinterestBoardModalOpen, setIsPinterestBoardModalOpen] = useState(false);
  const [openPinterestSettingsNonce, setOpenPinterestSettingsNonce] = useState(0);
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [pendingPinterestMoveItems, setPendingPinterestMoveItems] = useState<BatchExtractedItem[] | null>(null);
  const [pinterestSelectionResetNonce, setPinterestSelectionResetNonce] = useState(0);
  const [isMoodboardOpen, setIsMoodboardOpen] = useState(false);
  const [selectedItem, setSelectedItem] = useState<ThumbnailItem | null>(null);
  const [thumbnailToDelete, setThumbnailToDelete] = useState<ThumbnailItem | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const pinterest = usePinterest(activeSection === 'pinterest');

  // Collections / Boards State
  const [collections, setCollections] = useState<CollectionBoard[]>([]);
  const [activeCollectionId, setActiveCollectionId] = useState<string>('');
  const [selectedBoardId, setSelectedBoardId] = useState<string | null>(null);

  // Categories State
  const [categories, setCategories] = useState<string[]>([]);

  // Filters State
  const [filters, setFilters] = useState<FilterState>({
    searchQuery: '',
    selectedNiche: 'All',
    selectedStyles: [],
    selectedColors: [],
    selectedEmotion: null,
    sortBy: 'random'
  });

  const invalidateRef = useRef(invalidateGallery);
  useEffect(() => {
    invalidateRef.current = invalidateGallery;
  }, [invalidateGallery]);

  // Restore stored preferences and sync on mount
  useEffect(() => {
    try {
      const storedCols = localStorage.getItem('thumbfeed_columns');
      if (storedCols) {
        const val = parseInt(storedCols, 10);
        if (val >= 2 && val <= 6) setColumns(val);
      }
      const storedCardInfo = localStorage.getItem('thumbfeed_show_card_info');
      if (storedCardInfo !== null) {
        setShowCardInfo(storedCardInfo === 'true');
      }
      const storedCollapsed = localStorage.getItem('thumbfeed_sidebar_collapsed');
      if (storedCollapsed !== null) {
        setIsSidebarCollapsed(storedCollapsed === 'true');
      }
      setCategories(getAllCategories());
    } catch {}

    syncCategoriesFromServer().then((c) => {
      if (Array.isArray(c)) setCategories(c);
    }).catch(() => {});

    const handleR2Synced = () => {
      syncCategoriesFromServer().then((c) => {
        if (Array.isArray(c)) setCategories(c);
      }).catch(() => {});
      invalidateRef.current();
    };

    window.addEventListener('thumbfeed_r2_synced', handleR2Synced);
    return () => {
      window.removeEventListener('thumbfeed_r2_synced', handleR2Synced);
    };
  }, []);

  // Support deep linking via ?item=<thumbnailId> and ?section=pinterest
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const sp = new URLSearchParams(window.location.search);
    if (sp.get('section') === 'pinterest') {
      setActiveSection('pinterest');
    }
    const itemId = sp.get('item')?.trim();
    if (!itemId) return;
    let cancelled = false;
    fetch(`/api/gallery?id=${encodeURIComponent(itemId)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && Array.isArray(data?.items) && data.items[0]) {
          setSelectedItem(data.items[0] as ThumbnailItem);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  // Keep user boards strictly scoped to the signed-in account
  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      clearLocalUserCollections();
      setCollections([]);
      setSelectedBoardId(null);
      setActiveCollectionId('');
      return;
    }

    setCollections(getStoredCollections());
    syncBoardsFromServer()
      .then((b) => {
        if (Array.isArray(b)) setCollections(b);
      })
      .catch(() => {});

    const handleR2SyncedBoards = () => {
      syncBoardsFromServer()
        .then((b) => {
          if (Array.isArray(b)) setCollections(b);
        })
        .catch(() => {});
    };
    window.addEventListener('thumbfeed_r2_synced', handleR2SyncedBoards);
    return () => {
      window.removeEventListener('thumbfeed_r2_synced', handleR2SyncedBoards);
    };
  }, [authLoading, user]);

  // Auto-dismiss transient toast notifications
  useEffect(() => {
    if (!toastMessage) return;
    const timer = window.setTimeout(() => setToastMessage(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toastMessage]);

  // Subscribe to category updates
  useEffect(() => {
    const unsub = subscribeCategories((cats) => setCategories(cats));
    return () => unsub();
  }, []);

  const handleToggleSidebar = useCallback(() => {
    setIsSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('thumbfeed_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('thumbfeed_show_card_info', String(showCardInfo));
    } catch {}
  }, [showCardInfo]);

  const handleToggleCardInfo = useCallback((forceVal?: boolean) => {
    setShowCardInfo(prev => (typeof forceVal === 'boolean' ? forceVal : !prev));
  }, []);

  const handleColumnsChange = useCallback((cols: number) => {
    const val = Math.min(6, Math.max(2, cols));
    setColumns(val);
    try {
      localStorage.setItem('thumbfeed_columns', String(val));
    } catch {}
  }, []);

  const handleShuffle = useCallback(() => {
    setFilters(prev => ({ ...prev, sortBy: 'random' }));
    setShuffleSeed(Date.now());
  }, []);

  const handleQueryChange = useCallback((q: string) => {
    setFilters(prev => ({ ...prev, searchQuery: q }));
  }, []);

  const handleSelectNiche = useCallback((niche: string) => {
    setFilters(prev => ({ ...prev, selectedNiche: niche }));
    setSelectedBoardId(null);
  }, []);

  const handleSelectBoard = useCallback((boardId: string | null) => {
    setSelectedBoardId(boardId);
  }, []);

  const handleOpenMoodboard = useCallback(() => {
    if (!user) {
      setToastMessage('Sign in with Google from the sidebar to create and sync boards.');
      return;
    }
    setIsMoodboardOpen(true);
  }, [user]);

  const handleOpenAdd = useCallback(() => {
    setPendingPinterestMoveItems(null);
    setIsAddOpen(true);
  }, []);

  const handleMovePinsToThumbnails = useCallback(
    (selectedPins: PinterestPin[]) => {
      if (!isAdmin) {
        setToastMessage('Admin sign-in is required to move pins to Thumbnails.');
        return;
      }
      const accountCreator =
        pinterest.config?.account?.name ||
        pinterest.config?.account?.username ||
        'Pinterest Curator';

      const mapped: BatchExtractedItem[] = [];
      for (const pin of selectedPins) {
        const candidates = collectPublicPinimgCandidates(pin);
        if (candidates.length === 0) continue;
        const cleanPinId = String(pin.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
        const previewProxy = pin.proxyMediumUrl || pin.proxyOriginalUrl;
        mapped.push({
          id: cleanPinId ? `thumb-pin-${cleanPinId}` : `thumb-pin-${Date.now()}`,
          url: (pin.pinUrl || '').slice(0, 2048),
          title: (pin.title?.trim() || 'Pinterest Pin').slice(0, 180),
          creator: String(accountCreator).trim().slice(0, 100) || 'Pinterest Curator',
          imageUrl: candidates[0],
          fallbackImageUrls: candidates.slice(1),
          previewFallbackUrl: previewProxy,
          niche: '' as ThumbnailItem['niche'],
          tags: [],
          boardIds: [],
          selected: true,
        });
      }

      if (mapped.length === 0) {
        setToastMessage('Selected pins do not have public CDN images available to move.');
        return;
      }

      setPendingPinterestMoveItems(mapped);
      setIsAddOpen(true);
    },
    [isAdmin, pinterest.config?.account?.name, pinterest.config?.account?.username]
  );

  const handleCloseMobileSidebar = useCallback(() => {
    setIsMobileSidebarOpen(false);
  }, []);

  const handleHeaderToggleSidebar = useCallback(() => {
    if (window.innerWidth < 768) {
      setIsMobileSidebarOpen(true);
    } else {
      handleToggleSidebar();
    }
  }, [handleToggleSidebar]);

  // Category Add / Remove
  const handleAddCategory = useCallback((name: string) => {
    const updated = addCategory(name);
    setCategories(updated);
  }, []);

  const handleRemoveCategory = useCallback((name: string) => {
    const updated = removeCategory(name);
    setCategories(updated);
    setFilters(prev =>
      prev.selectedNiche.toLowerCase() === name.toLowerCase()
        ? { ...prev, selectedNiche: 'All' }
        : prev
    );
  }, []);

  // Server Gallery queries
  const debouncedSearch = useDebouncedValue(filters.searchQuery.trim(), 300);
  const galleryKey = useMemo(() => ({
    section: 'thumbnails' as const,
    search: debouncedSearch,
    niche: filters.selectedNiche,
    styles: filters.selectedStyles,
    colors: filters.selectedColors,
    sort: filters.sortBy,
    seed: shuffleSeed,
  }), [debouncedSearch, filters.selectedNiche, filters.selectedStyles, filters.selectedColors, filters.sortBy, shuffleSeed]);

  const gallery = useGallery(galleryKey);
  const facetsQuery = useGalleryFacets('thumbnails');
  const queryClient = useQueryClient();

  const galleryItems = useMemo(() => {
    const raw = (gallery.data?.pages || []).flatMap((page) => page.items);
    const seenIds = new Set<string>();
    const seenFingerprints = new Set<string>();
    const deduped: ThumbnailItem[] = [];

    for (const item of raw) {
      if (!item || !item.id) continue;
      const fp = extractItemFingerprint(item);

      if (!seenIds.has(item.id) && !seenFingerprints.has(fp)) {
        seenIds.add(item.id);
        seenFingerprints.add(fp);
        deduped.push(item);
      }
    }
    return deduped;
  }, [gallery.data]);
  const galleryTotal = gallery.data?.pages[0]?.total ?? 0;
  const fullLibraryTotal = facetsQuery.data?.total ?? galleryTotal;

  const categoryCounts = useMemo(
    () => facetsQuery.data?.nicheCounts ?? { All: 0 },
    [facetsQuery.data]
  );

  // Independent queries for selected board & Moodboard drawer so saved items show even before loading in Thumbnail tab
  const selectedBoardObj = useMemo(
    () => (selectedBoardId ? collections.find((c) => c.id === selectedBoardId) || null : null),
    [collections, selectedBoardId]
  );
  const effectiveMoodboardId = activeCollectionId || (collections[0]?.id || '');
  const moodboardBoardObj = useMemo(
    () =>
      isMoodboardOpen && effectiveMoodboardId
        ? collections.find((c) => c.id === effectiveMoodboardId) || null
        : null,
    [collections, effectiveMoodboardId, isMoodboardOpen]
  );

  const selectedBoardItemsQuery = useBoardItems(
    selectedBoardId,
    selectedBoardObj?.thumbnailIds || [],
    Boolean(selectedBoardId && user)
  );
  const moodboardItemsQuery = useBoardItems(
    isMoodboardOpen ? effectiveMoodboardId : null,
    moodboardBoardObj?.thumbnailIds || [],
    Boolean(isMoodboardOpen && user && effectiveMoodboardId)
  );

  const moodboardSavedThumbnails = useMemo(() => {
    const merged = new Map<string, ThumbnailItem>();
    for (const it of moodboardItemsQuery.data || []) {
      if (it?.id) merged.set(it.id, it);
    }
    for (const it of galleryItems) {
      if (it?.id && !merged.has(it.id)) merged.set(it.id, it);
    }
    return Array.from(merged.values());
  }, [moodboardItemsQuery.data, galleryItems]);

  // If a board is selected, show that board's items independently of Thumbnail tab pagination/filters
  const displayedItems = useMemo(() => {
    if (!selectedBoardId) return galleryItems;
    const targetIds = selectedBoardObj?.thumbnailIds || [];
    const byId = new Map<string, ThumbnailItem>();
    for (const it of selectedBoardItemsQuery.data || []) {
      if (it?.id) byId.set(it.id, it);
    }
    for (const it of galleryItems) {
      if (it?.id && !byId.has(it.id)) byId.set(it.id, it);
    }

    let resolved: ThumbnailItem[] = [];
    if (targetIds.length > 0) {
      for (const id of targetIds) {
        const hit = byId.get(id);
        if (hit) resolved.push(hit);
      }
    } else if (selectedBoardItemsQuery.data) {
      resolved = selectedBoardItemsQuery.data;
    }

    const q = debouncedSearch.trim();
    if (q) {
      resolved = resolved.filter((item) => doesThumbnailMatchSearch(item, q));
    }
    return resolved;
  }, [selectedBoardId, selectedBoardObj, selectedBoardItemsQuery.data, galleryItems, debouncedSearch]);

  const isFeedLoading = selectedBoardId ? selectedBoardItemsQuery.isLoading : gallery.isLoading;
  const displayedTotal = selectedBoardId ? displayedItems.length : galleryTotal;

  // Infinite scroll (900px pre-trigger so next page loads smoothly ahead of scroll)
  const mainScrollRef = useRef<HTMLElement | null>(null);
  const loadMoreRef = useRef<HTMLDivElement | null>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = gallery;
  useEffect(() => {
    if (!hasNextPage || isFetchingNextPage || selectedBoardId) return;
    const el = loadMoreRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const mainEl = mainScrollRef.current;
    const mainOverflowY = mainEl ? window.getComputedStyle(mainEl).overflowY : '';
    const scrollRoot =
      mainOverflowY === 'auto' || mainOverflowY === 'scroll' ? mainEl : null;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          fetchNextPage();
        }
      },
      { root: scrollRoot, rootMargin: '900px 0px' }
    );
    io.observe(el);
    return () => io.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, selectedBoardId]);

  // Notify InitialLoader once initial gallery data and top visible thumbnails are decoded
  const galleryReadySentRef = useRef(false);
  useEffect(() => {
    if (typeof window === 'undefined' || galleryReadySentRef.current) return;
    if (gallery.isLoading) return;

    let cancelled = false;
    const finishReady = () => {
      if (cancelled || galleryReadySentRef.current) return;
      galleryReadySentRef.current = true;
      (window as Window & { __tfGalleryReady?: boolean }).__tfGalleryReady = true;
      window.dispatchEvent(new CustomEvent('thumbfeed:gallery-ready'));
    };

    const estimatedCardWidth = Math.max(
      220,
      Math.round((window.innerWidth - (isSidebarCollapsed ? 88 : 246)) / Math.max(1, columns))
    );
    const dpr = Math.min(2, Math.max(1, window.devicePixelRatio || 1));

    const topUrls = displayedItems
      .slice(0, 6)
      .map((item) => getResponsiveCardImageUrl(item, estimatedCardWidth, dpr))
      .filter(Boolean);

    if (topUrls.length === 0) {
      finishReady();
      return;
    }

    const raceTimeout = window.setTimeout(finishReady, 450);

    Promise.all(
      topUrls.slice(0, 4).map(
        (url) =>
          new Promise<void>((resolve) => {
            if (isImageLoaded(url)) {
              resolve();
              return;
            }
            const img = new window.Image();
            img.decoding = 'async';
            img.onload = () => {
              markImageLoaded(url);
              resolve();
            };
            img.onerror = () => resolve();
            img.src = url;
          })
      )
    ).then(() => {
      window.clearTimeout(raceTimeout);
      finishReady();
    });

    return () => {
      cancelled = true;
      window.clearTimeout(raceTimeout);
    };
  }, [gallery.isLoading, displayedItems, columns, isSidebarCollapsed]);

  // Subtle dynamic entrance animation when InitialLoader glides upward
  const [isWorkspaceRevealing, setIsWorkspaceRevealing] = useState(false);
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onSplashExit = () => setIsWorkspaceRevealing(true);
    window.addEventListener('thumbfeed:splash-exit', onSplashExit);
    return () => window.removeEventListener('thumbfeed:splash-exit', onSplashExit);
  }, []);

  // Preload PinterestWorkspace bundle chunk once Thumbnails feed is ready so switching tabs is instant
  useEffect(() => {
    if (typeof window === 'undefined' || !pinterest.config?.connected) return;
    let cancelled = false;
    const preloadChunk = () => {
      if (cancelled) return;
      void import('../components/pinterest/PinterestWorkspace');
    };
    const win = window as Window & { __tfGalleryReady?: boolean };
    if (win.__tfGalleryReady) {
      const t = window.setTimeout(preloadChunk, 300);
      return () => {
        cancelled = true;
        window.clearTimeout(t);
      };
    }
    window.addEventListener('thumbfeed:gallery-ready', preloadChunk, { once: true });
    const fallback = window.setTimeout(preloadChunk, 1600);
    return () => {
      cancelled = true;
      window.removeEventListener('thumbfeed:gallery-ready', preloadChunk);
      window.clearTimeout(fallback);
    };
  }, [pinterest.config?.connected]);

  // Add handlers
  const handleAddThumbnail = useCallback((item: ThumbnailItem) => {
    saveStoredThumbnail(item);
    invalidateGallery();
    setCollections(getStoredCollections());
  }, [invalidateGallery]);

  const handleAddMultipleThumbnails = useCallback((items: ThumbnailItem[]) => {
    saveStoredThumbnails(items);
    invalidateGallery();
    setCollections(getStoredCollections());
  }, [invalidateGallery]);

  const handleDeleteThumbnail = useCallback(async (item: ThumbnailItem) => {
    setThumbnailToDelete(null);
    setSelectedItem(prev =>
      prev && (prev.id === item.id || prev.imageUrl === item.imageUrl) ? null : prev
    );

    queryClient.setQueriesData({ queryKey: ['gallery'] }, (old: any) => {
      if (!old || !old.pages) return old;
      return {
        ...old,
        pages: old.pages.map((p: any) => ({
          ...p,
          items: (p.items || []).filter((it: ThumbnailItem) => {
            if (it.id && item.id && it.id === item.id) return false;
            if (it.imageUrl && item.imageUrl && it.imageUrl === item.imageUrl) return false;
            return true;
          }),
          total: Math.max(0, (p.total || 0) - 1),
        })),
      };
    });

    setCollections(prev => {
      let changed = false;
      const cleaned = prev.map(b => {
        if (!b.thumbnailIds.includes(item.id)) return b;
        changed = true;
        return {
          ...b,
          thumbnailIds: b.thumbnailIds.filter(id => id !== item.id),
        };
      });
      if (changed) {
        syncBoardsToServer(cleaned);
      }
      return cleaned;
    });

    setToastMessage('Thumbnail deleted');

    try {
      await deleteStoredThumbnailPermanently({ id: item.id, imageUrl: item.imageUrl });
      invalidateGallery();
    } catch (e) {
      console.warn('Permanent deletion error:', e);
    }
  }, [invalidateGallery, queryClient]);

  const handleEditMetadata = useCallback(async (
    item: ThumbnailItem,
    updates: { title: string; creator: string; viewsEstimate: string; searchKeywords?: string }
  ) => {
    const cleanTitle = updates.title.trim().slice(0, 180) || item.title;
    const cleanCreator = updates.creator.trim().slice(0, 100);
    const rawViews = updates.viewsEstimate.trim();
    const cleanViews = rawViews ? formatShortViews(rawViews) || rawViews.slice(0, 32) : '';
    const hasSearchKeywordsUpdate = typeof updates.searchKeywords === 'string';
    const cleanSearchKeywords = hasSearchKeywordsUpdate
      ? updates.searchKeywords!.trim().slice(0, 2000)
      : undefined;

    const updated: ThumbnailItem = {
      ...item,
      title: cleanTitle,
      creator: cleanCreator || undefined,
      viewsEstimate: cleanViews || undefined,
      ...(hasSearchKeywordsUpdate
        ? { searchKeywords: cleanSearchKeywords || undefined }
        : {}),
    };

    updateCachedYouTubeDetail(updated, {
      title: cleanTitle,
      creator: cleanCreator,
      views: cleanViews,
    });
    updateStoredThumbnail(updated);
    setSelectedItem(updated);

    queryClient.setQueriesData({ queryKey: ['gallery'] }, (old: any) => {
      if (!old || !old.pages) return old;
      return {
        ...old,
        pages: old.pages.map((p: any) => ({
          ...p,
          items: (p.items || []).map((it: ThumbnailItem) =>
            it.id === item.id || it.imageUrl === item.imageUrl
              ? {
                  ...it,
                  title: cleanTitle,
                  creator: cleanCreator || undefined,
                  viewsEstimate: cleanViews || undefined,
                  ...(hasSearchKeywordsUpdate
                    ? { searchKeywords: cleanSearchKeywords || undefined }
                    : {}),
                }
              : it
          ),
        })),
      };
    });

    try {
      const token = await getIdToken();
      if (!token) {
        setToastMessage('Sign in as admin to sync edits to cloud');
        return;
      }
      const res = await fetch('/api/thumbnails/update', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          id: item.id,
          imageUrl: item.imageUrl,
          title: cleanTitle,
          creator: cleanCreator,
          viewsEstimate: cleanViews,
          ...(hasSearchKeywordsUpdate ? { searchKeywords: cleanSearchKeywords } : {}),
        }),
      });
      if (res.ok) {
        setToastMessage('Details updated');
      } else {
        setToastMessage('Updated locally (server sync failed)');
      }
      invalidateGallery();
    } catch (e) {
      console.warn('Failed to persist metadata update:', e);
    }
  }, [getIdToken, invalidateGallery, queryClient]);

  // Boards / Collections Handlers
  const handleCreateCollection = useCallback((name: string, desc: string) => {
    if (!user) {
      setToastMessage('Sign in with Google to create synced boards.');
      return;
    }
    const newId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `board-${crypto.randomUUID().slice(0, 8)}`
        : `board-${Date.now()}`;
    const newBoard: CollectionBoard = {
      id: newId,
      name,
      description: desc,
      thumbnailIds: [],
      createdAt: new Date().toISOString()
    };
    const updated = saveCollection(newBoard);
    setCollections(updated);
    setActiveCollectionId(newBoard.id);
  }, [user]);

  const handleDeleteCollection = useCallback((id: string) => {
    const updated = deleteCollection(id);
    setCollections(updated);
    setSelectedBoardId(prev => (prev === id ? null : prev));
    setActiveCollectionId(prev => (prev === id ? (updated[0]?.id || '') : prev));
  }, []);

  const handleRemoveFromCollection = useCallback((thumbId: string) => {
    if (!effectiveMoodboardId) return;
    const updated = toggleThumbnailInCollection(effectiveMoodboardId, thumbId);
    setCollections(updated);
  }, [effectiveMoodboardId]);

  const activeBoardObj = selectedBoardId ? collections.find(c => c.id === selectedBoardId) : null;
  const activeFilterNames: string[] = [];
  if (filters.selectedNiche && filters.selectedNiche !== 'All') {
    activeFilterNames.push(filters.selectedNiche);
  }
  if (filters.selectedStyles.length > 0) {
    activeFilterNames.push(...filters.selectedStyles);
  }
  if (filters.selectedColors.length > 0) {
    activeFilterNames.push(...filters.selectedColors);
  }
  if (filters.selectedEmotion) {
    activeFilterNames.push(filters.selectedEmotion);
  }

  const hasActiveContext = Boolean(activeBoardObj || activeFilterNames.length > 0);
  const currentViewTitle = activeBoardObj
    ? activeBoardObj.name
    : activeFilterNames.length > 0
      ? activeFilterNames.join(' · ')
      : 'Thumbnail';

  const scrollRestoreKey = selectedBoardId
    ? `board:${selectedBoardId}`
    : `niche:${filters.selectedNiche}:q:${debouncedSearch}:sort:${filters.sortBy}`;

  const handleClearContext = useCallback(() => {
    setSelectedBoardId(null);
    setFilters(prev => ({
      ...prev,
      selectedNiche: 'All',
      selectedStyles: [],
      selectedColors: [],
      selectedEmotion: null,
    }));
  }, []);

  const handleGridSignIn = useCallback(() => {
    void signIn();
  }, [signIn]);

  return (
    <div className="min-h-screen md:h-screen md:overflow-hidden bg-transparent text-white flex select-none overflow-x-clip md:p-2.5">

      {/* Sleek Sidebar */}
      <AppSidebar
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={handleToggleSidebar}
        selectedNiche={filters.selectedNiche}
        onSelectNiche={handleSelectNiche}
        categoryCounts={categoryCounts}
        collections={collections}
        selectedBoardId={selectedBoardId}
        onSelectBoard={handleSelectBoard}
        onOpenMoodboard={handleOpenMoodboard}
        onShuffle={handleShuffle}
        categories={categories}
        onAddCategory={isAdmin ? handleAddCategory : undefined}
        onRemoveCategory={isAdmin ? handleRemoveCategory : undefined}
        totalThumbnailsCount={fullLibraryTotal}
        isMobileOpen={isMobileSidebarOpen}
        onCloseMobile={handleCloseMobileSidebar}
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        pinterestConfig={pinterest.config}
        loadingPinterestConfig={pinterest.loadingConfig}
        pinterestBoards={pinterest.selectedBoards}
        activePinterestBoardId={pinterest.activeBoardId}
        onSelectPinterestBoard={pinterest.setActiveBoardId}
        onOpenPinterestBoardManager={() => setIsPinterestBoardModalOpen(true)}
        pinterestTotalPinsCount={pinterest.allPins.length}
        pinterestSyncProgress={pinterest.syncProgress}
        isConnectingPinterest={pinterest.isConnecting}
        isConnectingPinterestTimedHint={pinterest.connectingTimedHint}
        lastPinterestOAuthUrl={pinterest.lastOAuthUrl}
        onConnectPinterest={pinterest.connectPinterest}
        onCancelConnectPinterest={pinterest.cancelConnecting}
        onFetchPinterestOAuthUrl={pinterest.fetchOAuthUrl}
        onConnectPinterestWithToken={pinterest.connectWithToken}
        onCompleteManualPinterestOAuth={pinterest.completeManualOAuth}
        onDisconnectPinterest={pinterest.disconnectPinterest}
        onTestPinterestConnection={pinterest.testConnection}
        onSavePinterestCredentials={pinterest.saveAppCredentials}
        onClearPinterestCredentials={pinterest.clearAppCredentials}
        onUpdatePinterestPreferences={pinterest.updatePreferences}
        onSyncPinterestNow={() => void pinterest.runProgressiveSync({ force: true })}
        openPinterestSettingsNonce={openPinterestSettingsNonce}
        onYouTubeSynced={invalidateGallery}
      />

      {/* Floating Right Main Workspace Glass Pane */}
      <div
        className={`flex-1 flex flex-col min-w-0 transition-all duration-200 md:h-[calc(100vh-20px)] md:rounded-[20px] md:glass-workspace md:overflow-hidden overflow-x-clip ${
          isSidebarCollapsed ? 'md:ml-[70px]' : 'md:ml-[226px]'
        }`}
      >
        {activeSection === 'pinterest' ? (
          <PinterestWorkspace
            isSignedIn={Boolean(user)}
            onSignIn={handleGridSignIn}
            config={pinterest.config}
            loadingConfig={pinterest.loadingConfig}
            selectedBoards={pinterest.selectedBoards}
            pins={pinterest.filteredPins}
            totalLoadedCount={pinterest.allPins.length}
            activeBoardId={pinterest.activeBoardId}
            searchQuery={pinterest.searchQuery}
            onSearchChange={pinterest.setSearchQuery}
            layout={pinterest.layout}
            columns={pinterest.columns}
            onLayoutChange={(nextLayout) => void pinterest.updatePreferences({ layout: nextLayout })}
            onColumnsChange={(nextCols) => void pinterest.updatePreferences({ columns: nextCols })}
            syncProgress={pinterest.syncProgress}
            isLoadingInitialPins={pinterest.isLoadingInitialPins}
            isConnecting={pinterest.isConnecting}
            connectingTimedHint={pinterest.connectingTimedHint}
            lastOAuthUrl={pinterest.lastOAuthUrl}
            errorState={pinterest.errorState}
            onClearError={() => pinterest.setErrorState(null)}
            statusNotice={pinterest.statusNotice}
            onClearNotice={() => pinterest.setStatusNotice(null)}
            onConnect={pinterest.connectPinterest}
            onCancelConnect={pinterest.cancelConnecting}
            onFetchOAuthUrl={pinterest.fetchOAuthUrl}
            onConnectWithToken={pinterest.connectWithToken}
            onCompleteManualOAuth={pinterest.completeManualOAuth}
            onSyncNow={() => void pinterest.runProgressiveSync({ force: true })}
            onOpenPinterestSettings={() => setOpenPinterestSettingsNonce((n) => n + 1)}
            onFetchAvailableBoards={pinterest.fetchAvailableBoards}
            onSaveSelectedBoards={pinterest.saveSelectedBoards}
            isBoardModalOpen={isPinterestBoardModalOpen}
            onOpenBoardModal={() => setIsPinterestBoardModalOpen(true)}
            onCloseBoardModal={() => setIsPinterestBoardModalOpen(false)}
            onToggleSidebar={handleHeaderToggleSidebar}
            canMoveToThumbnails={isAdmin}
            onMovePinsToThumbnails={handleMovePinsToThumbnails}
            selectionResetNonce={pinterestSelectionResetNonce}
          />
        ) : (
        <>
        {/* Sleek Obsidian Header */}
        <AppHeader
          query={filters.searchQuery}
          onQueryChange={handleQueryChange}
          resultCount={displayedTotal}
          selectedNiche={currentViewTitle}
          hasActiveContext={hasActiveContext}
          onClearContext={handleClearContext}
          columns={columns}
          onColumnsChange={handleColumnsChange}
          showCardInfo={showCardInfo}
          onToggleCardInfo={handleToggleCardInfo}
          onShuffle={handleShuffle}
          onOpenAdd={isAdmin ? handleOpenAdd : undefined}
          isSidebarCollapsed={isSidebarCollapsed}
          onToggleSidebar={handleHeaderToggleSidebar}
        />

        {/* Gallery Feed Stage (independent scroll container on desktop so cards never cross the topbar) */}
        <main
          ref={mainScrollRef}
          onAnimationEnd={() => setIsWorkspaceRevealing(false)}
          className={`feed-scroll relative z-[1] isolate flex-1 md:min-h-0 md:overflow-y-auto px-4 sm:px-6 lg:px-8 py-5 ${
            isWorkspaceRevealing ? 'tf-workspace-reveal' : ''
          }`}
        >

          {/* Empty State */}
          {displayedItems.length === 0 && !isFeedLoading ? (
            <div className="flex flex-col items-center justify-center py-20 px-6 text-center max-w-sm mx-auto my-8 rounded-[20px] glass-card">
              <div className="w-12 h-12 rounded-xl glass-control flex items-center justify-center text-white/55 mb-4">
                <Compass className="w-6 h-6" />
              </div>
              <h3 className="text-sm font-medium text-white/90">No thumbnails found</h3>
              <p className="text-xs text-white/55 mt-1">
                {selectedBoardId
                  ? 'This board is empty. Inspect thumbnails in the feed to save them here.'
                  : filters.searchQuery
                    ? 'Try adjusting your search terms.'
                    : 'Get started by uploading or importing YouTube thumbnails.'}
              </p>

              <div className="mt-5 flex gap-2">
                {selectedBoardId ? (
                  <button
                    type="button"
                    onClick={() => setSelectedBoardId(null)}
                    className="px-3.5 py-1.5 rounded-lg glass-control text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    View All Feed
                  </button>
                ) : filters.searchQuery || filters.selectedNiche !== 'All' ? (
                  <button
                    type="button"
                    onClick={() => setFilters(prev => ({ ...prev, searchQuery: '', selectedNiche: 'All' }))}
                    className="px-3.5 py-1.5 rounded-lg glass-control text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    Clear Filters
                  </button>
                ) : isAdmin ? (
                  <button
                    type="button"
                    onClick={() => setIsAddOpen(true)}
                    className="flex items-center gap-2 px-4 py-2 rounded-lg bg-white text-black text-xs font-semibold hover:bg-neutral-200 transition-colors shadow-sm cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>Add Thumbnails</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : (
            <>
              {/* Windowed Thumbnail Grid */}
              <VirtualizedGalleryGrid
                items={displayedItems}
                columns={columns}
                showCardInfo={showCardInfo}
                onInspect={setSelectedItem}
                onDelete={isAdmin ? setThumbnailToDelete : undefined}
                collections={collections}
                onCollectionsChange={setCollections}
                isSignedIn={Boolean(user)}
                onSignIn={handleGridSignIn}
                scrollRestoreKey={scrollRestoreKey}
              />

              {/* Infinite scroll load more */}
              {gallery.hasNextPage && !selectedBoardId && (
                <div className="mt-10 flex flex-col items-center gap-3">
                  <div ref={loadMoreRef} aria-hidden="true" className="h-1 w-full" />
                  <button
                    type="button"
                    onClick={() => gallery.fetchNextPage()}
                    disabled={gallery.isFetchingNextPage}
                    className="px-4 py-2 rounded-[14px] glass-control text-xs font-medium text-white/85 hover:text-white transition-all disabled:opacity-50 active:scale-[0.98] cursor-pointer"
                  >
                    {gallery.isFetchingNextPage ? 'Loading…' : 'Load more'}
                  </button>
                </div>
              )}

              {isFeedLoading && displayedItems.length === 0 && (
                <div className="flex justify-center py-24 text-xs font-mono text-white/30">
                  {selectedBoardId ? 'Loading board…' : 'Loading feed…'}
                </div>
              )}
            </>
          )}

        </main>
        </>
        )}
      </div>

      {/* Moodboard Drawer (loaded lazily when opened) */}
      {isMoodboardOpen && (
        <MoodboardDrawer
          isOpen={isMoodboardOpen}
          onClose={() => setIsMoodboardOpen(false)}
          savedThumbnails={moodboardSavedThumbnails}
          isLoadingItems={moodboardItemsQuery.isLoading}
          collections={collections}
          activeCollectionId={effectiveMoodboardId}
          onSelectCollection={setActiveCollectionId}
          onCreateCollection={handleCreateCollection}
          onDeleteCollection={handleDeleteCollection}
          onRemoveItem={handleRemoveFromCollection}
          onInspectItem={setSelectedItem}
        />
      )}

      {/* Add Modal (Admin only, loaded lazily when opened) */}
      {isAdmin && isAddOpen && (
        <AddModal
          isOpen={isAddOpen}
          onClose={() => {
            setIsAddOpen(false);
            setPendingPinterestMoveItems(null);
          }}
          onAddThumbnail={handleAddThumbnail}
          onAddMultipleThumbnails={handleAddMultipleThumbnails}
          collections={collections}
          onCollectionsChange={setCollections}
          initialPinterestItems={pendingPinterestMoveItems}
          onBatchSaved={(count, source) => {
            if (source === 'pinterest' && pendingPinterestMoveItems) {
              setPinterestSelectionResetNonce((n) => n + 1);
              setToastMessage(
                `Moved ${count} ${count === 1 ? 'thumbnail' : 'thumbnails'} to Thumbnails & Cloudflare R2`
              );
            } else {
              setToastMessage(
                `Uploaded ${count} ${count === 1 ? 'thumbnail' : 'thumbnails'} to Cloudflare R2`
              );
            }
          }}
        />
      )}

      {/* Thumbnail Inspection Modal (loaded lazily when inspecting a card) */}
      {selectedItem && (
        <ThumbnailModal
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
          onDelete={isAdmin ? handleDeleteThumbnail : undefined}
          onEditMetadata={isAdmin ? handleEditMetadata : undefined}
          collections={collections}
          onCollectionsChange={setCollections}
        />
      )}

      {/* Delete Confirmation Modal (loaded lazily when confirming delete) */}
      {thumbnailToDelete && (
        <DeleteConfirmModal
          item={thumbnailToDelete}
          isOpen={Boolean(thumbnailToDelete)}
          onClose={() => setThumbnailToDelete(null)}
          onConfirm={handleDeleteThumbnail}
        />
      )}

      {/* Toast Notification Banner */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-full glass-popover text-white text-xs flex items-center gap-3 animate-in slide-in-from-bottom-2"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            aria-label="Dismiss notification"
            className="text-white/50 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

    </div>
  );
}
