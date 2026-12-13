import { ThumbnailItem } from './types';

const CACHE_KEY = 'thumbvault_yt_metadata_cache_v3';
const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export interface CachedYTDetail {
  videoId: string;
  title?: string;
  creator?: string;
  views?: string;
  subscribers?: string;
  publishedTime?: string;
  source?: 'youtube-api-v3' | 'scrape';
  cachedAt: number;
}

const MAX_CACHE_ENTRIES = 800;

// In-memory LRU cache for fast lookups
const memoryCache = new Map<string, CachedYTDetail>();
let isLoadedFromStorage = false;

function setLruCacheEntry(key: string, value: CachedYTDetail): void {
  if (memoryCache.has(key)) {
    memoryCache.delete(key);
  } else if (memoryCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey !== undefined) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, value);
}

function normalizeCreatorName(name?: string): string {
  if (!name || !name.trim()) return 'Unknown';
  const lower = name.toLowerCase().trim();
  if (
    lower.includes('tanzee') ||
    lower === 'youtube creator' ||
    lower === 'curated' ||
    lower === 'unknown'
  ) {
    return 'Unknown';
  }
  return name.trim();
}

function loadFromStorage() {
  if (isLoadedFromStorage || typeof window === 'undefined') return;
  isLoadedFromStorage = true;
  try {
    const raw = localStorage.getItem(CACHE_KEY);
    if (raw) {
      const parsed: Record<string, CachedYTDetail> = JSON.parse(raw);
      const now = Date.now();
      for (const [key, val] of Object.entries(parsed)) {
        if (val && val.videoId && now - (val.cachedAt || 0) < CACHE_TTL_MS) {
          val.creator = normalizeCreatorName(val.creator);
          setLruCacheEntry(key, val);
        }
      }
    }
  } catch (e) {
    console.warn('Failed to load YT metadata cache:', e);
  }
}

function saveToStorage() {
  if (typeof window === 'undefined') return;
  try {
    const obj: Record<string, CachedYTDetail> = {};
    memoryCache.forEach((val, key) => {
      obj[key] = val;
    });
    localStorage.setItem(CACHE_KEY, JSON.stringify(obj));
  } catch (e) {
    console.warn('Failed to save YT metadata cache:', e);
  }
}

/**
 * Extracts an 11-character YouTube video ID from various YouTube URL formats,
 * image URLs (img.youtube.com / i.ytimg.com), or raw item IDs.
 */
export function extractYoutubeVideoId(urlOrStr: string): string | null {
  if (!urlOrStr || typeof urlOrStr !== 'string') return null;

  const match = urlOrStr.match(
    /(?:v=|vi\/|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/|thumb-yt-|ch-yt-|yt-vid-)([a-zA-Z0-9_-]{11})/i
  );
  if (match && match[1]) {
    return match[1];
  }

  if (/^[a-zA-Z0-9_-]{11}$/.test(urlOrStr.trim())) {
    return urlOrStr.trim();
  }

  return null;
}

/**
 * Strict check determining whether a gallery item originates from YouTube
 * and returning its 11-character YouTube video ID. Non-YouTube thumbnails
 * (direct uploads, Pinterest imports, movie posters) strictly return null.
 */
export function getYouTubeVideoIdFromItem(item: Partial<ThumbnailItem>): string | null {
  if (!item || item.kind === 'poster') return null;

  if (typeof item.sourceUrl === 'string' && /youtube\.com|youtu\.be/i.test(item.sourceUrl)) {
    const m = item.sourceUrl.match(
      /(?:watch\?(?:.*&)?v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([a-zA-Z0-9_-]{11})/i
    );
    if (m?.[1]) return m[1];
  }

  if (typeof item.imageUrl === 'string' && /(?:i\.ytimg\.com|img\.youtube\.com)\/vi\//i.test(item.imageUrl)) {
    const m = item.imageUrl.match(/\/vi\/([a-zA-Z0-9_-]{11})/i);
    if (m?.[1]) return m[1];
  }

  if (typeof item.id === 'string') {
    const m = item.id.match(/^(?:thumb-yt-|ch-yt-|yt-vid-)([a-zA-Z0-9_-]{11})$/i);
    if (m?.[1]) return m[1];
  }

  return null;
}

// Keep track of IDs currently in-flight to avoid duplicate requests
const inFlightIds = new Set<string>();

/**
 * Proactively fetches YouTube details (title, creator, view count, subs, time) for items
 * that originate from YouTube and are missing channel name, views, or upload date.
 */
export async function fetchMissingYouTubeDetails(
  items: ThumbnailItem[]
): Promise<Record<string, { title?: string; creator?: string; views?: string; subscribers?: string; publishedTime?: string; source?: 'youtube-api-v3' | 'scrape' }>> {
  if (typeof window === 'undefined' || !items || items.length === 0) {
    return {};
  }

  loadFromStorage();

  const missingVideoIds: string[] = [];
  const now = Date.now();

  for (const item of items) {
    const vid = getYouTubeVideoIdFromItem(item);
    if (!vid) continue;

    const cached = memoryCache.get(vid);
    if (cached && now - cached.cachedAt < CACHE_TTL_MS) {
      continue;
    }

    if (!inFlightIds.has(vid)) {
      missingVideoIds.push(vid);
      inFlightIds.add(vid);
    }
  }

  if (missingVideoIds.length === 0) {
    const allCached: Record<string, { title?: string; creator?: string; views?: string; subscribers?: string; publishedTime?: string; source?: 'youtube-api-v3' | 'scrape' }> = {};
    memoryCache.forEach((v, k) => {
      allCached[k] = {
        title: v.title,
        creator: normalizeCreatorName(v.creator),
        views: v.views,
        subscribers: v.subscribers,
        publishedTime: v.publishedTime,
        source: v.source,
      };
    });
    return allCached;
  }

  const batch = missingVideoIds.slice(0, 50);

  try {
    const { getFirebaseIdToken } = await import('./firebase');
    const token = await getFirebaseIdToken();
    if (token) {
      const res = await fetch('/api/youtube/details', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ videoIds: batch, persist: true }),
      });

      if (res.ok) {
        const data = await res.json();
        const details: Record<
          string,
          { title?: string; creator?: string; views?: string; subscribers?: string; publishedTime?: string; source?: 'youtube-api-v3' | 'scrape' }
        > = data.details || {};

        for (const [vid, detail] of Object.entries(details)) {
          if (detail) {
            setLruCacheEntry(vid, {
              videoId: vid,
              title: detail.title,
              creator: normalizeCreatorName(detail.creator),
              views: detail.views,
              subscribers: detail.subscribers,
              publishedTime: detail.publishedTime,
              source: detail.source,
              cachedAt: Date.now(),
            });
          }
        }
        saveToStorage();
      }
    }
  } catch (err) {
    console.warn('Failed to fetch missing YouTube details:', err);
  } finally {
    batch.forEach((id) => inFlightIds.delete(id));
  }

  const allCached: Record<string, { title?: string; creator?: string; views?: string; subscribers?: string; publishedTime?: string; source?: 'youtube-api-v3' | 'scrape' }> = {};
  memoryCache.forEach((v, k) => {
    allCached[k] = {
      title: v.title,
      creator: normalizeCreatorName(v.creator),
      views: v.views,
      subscribers: v.subscribers,
      publishedTime: v.publishedTime,
      source: v.source,
    };
  });
  return allCached;
}

/**
 * Returns any cached metadata for a given YouTube item if available and fresh.
 */
export function getCachedYouTubeDetail(
  item: ThumbnailItem
): { title?: string; creator?: string; views?: string; subscribers?: string; publishedTime?: string; source?: 'youtube-api-v3' | 'scrape' } | null {
  loadFromStorage();
  const vid = getYouTubeVideoIdFromItem(item);
  if (!vid) return null;
  const found = memoryCache.get(vid);
  if (!found) return null;
  if (Date.now() - found.cachedAt >= CACHE_TTL_MS) return null;
  return found;
}

export function updateCachedYouTubeDetail(
  item: ThumbnailItem,
  updates: { title?: string; creator?: string; views?: string }
): void {
  if (typeof window === 'undefined') return;
  loadFromStorage();
  const vid = getYouTubeVideoIdFromItem(item);
  if (!vid) return;

  const existing = memoryCache.get(vid);
  setLruCacheEntry(vid, {
    videoId: vid,
    title: updates.title !== undefined ? updates.title : existing?.title,
    creator:
      updates.creator !== undefined
        ? normalizeCreatorName(updates.creator)
        : existing?.creator,
    views: updates.views !== undefined ? updates.views : existing?.views,
    subscribers: existing?.subscribers,
    publishedTime: existing?.publishedTime,
    source: existing?.source,
    cachedAt: Date.now(),
  });
  saveToStorage();
}

export function clearYouTubeMetadataCache(): void {
  memoryCache.clear();
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(CACHE_KEY);
    localStorage.removeItem('thumbvault_yt_metadata_cache_v2');
  } catch {}
}

export function isPlaceholderCreator(name?: string): boolean {
  if (!name || !name.trim()) return true;
  const lower = name.trim().toLowerCase();
  return (
    lower.includes('tanzee') ||
    lower === 'youtube creator' ||
    lower === 'curated' ||
    lower === 'unknown' ||
    lower === 'creator' ||
    lower === 'cloudflare r2'
  );
}

export function isPlaceholderTitle(title?: string): boolean {
  if (!title || !title.trim()) return true;
  const lower = title.trim().toLowerCase();
  return (
    lower === 'youtube thumbnail' ||
    lower === 'untitled thumbnail' ||
    lower === 'thumbnail preview' ||
    lower === 'imported r2 thumbnail' ||
    lower === 'thumbnail' ||
    lower === 'movie poster'
  );
}

export function resolveThumbnailDisplayMeta(
  item: ThumbnailItem,
  cachedYT: ReturnType<typeof getCachedYouTubeDetail> | null
): { title: string; creator: string; views: string; publishedTime: string } {
  const isYT = Boolean(getYouTubeVideoIdFromItem(item));
  const ytCache = isYT ? cachedYT : null;

  const itemCreator = !isPlaceholderCreator(item.creator) ? item.creator!.trim() : '';
  const cachedCreator =
    ytCache?.creator && !isPlaceholderCreator(ytCache.creator)
      ? ytCache.creator.trim()
      : '';
  const creator = itemCreator || cachedCreator;

  const cleanRawTitle = (raw: string) =>
    raw.replace(/^https?:\/\/(?:www\.)?youtube\.com\/[^\s]+\s*/i, '').trim();

  const itemTitle = !isPlaceholderTitle(item.title) ? cleanRawTitle(item.title) : '';
  const cachedTitle =
    ytCache?.title && !isPlaceholderTitle(ytCache.title)
      ? cleanRawTitle(ytCache.title)
      : '';
  const title = itemTitle || cachedTitle;

  const itemViews = (item.viewsEstimate ?? '').trim();
  const cachedViews = (ytCache?.views ?? '').trim();
  const views =
    isYT && ytCache?.source === 'youtube-api-v3' && item.ytMetaSource !== 'youtube-api-v3'
      ? cachedViews || itemViews
      : itemViews || cachedViews;

  const itemPub = (item.publishedTime ?? '').trim();
  const cachedPub = (ytCache?.publishedTime ?? '').trim();
  const publishedTime =
    isYT && ytCache?.source === 'youtube-api-v3' && item.ytMetaSource !== 'youtube-api-v3'
      ? cachedPub || itemPub
      : itemPub || cachedPub;

  return { title, creator, views, publishedTime };
}
