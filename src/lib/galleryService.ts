import fs from 'fs';
import path from 'path';
import { ThumbnailItem } from './types';
import {
  downloadJsonFromR2,
  uploadJsonToR2,
  listR2ImageFiles,
  getR2PublicUrl,
  deleteFromR2,
  extractR2KeyFromUrl,
  isR2Configured,
  R2_APP_DATA,
} from './r2';
import { extractItemFingerprint, deduplicateThumbnailItems } from './thumbnailDedupe';
import { formatShortViews, formatPublishedExactDate } from './formatViews';
import { isPlaceholderCreator, isPlaceholderTitle } from './youtubeMetadataCache';
import { doesThumbnailMatchSearch } from './searchMatch';
import {
  COLOR_FAMILY_ORDER,
  familyOfHex,
  familiesForItem,
  familiesFromHexes,
  type ColorFamily,
} from './colorFamilies';

export { extractItemFingerprint, deduplicateThumbnailItems };

const DATA_DIR = path.join(process.cwd(), 'data');
const THUMBNAILS_FILE = path.join(DATA_DIR, 'thumbnails.json');
const DELETED_FILE = path.join(DATA_DIR, 'deleted.json');
const TRASH_FILE = path.join(DATA_DIR, 'trash.json');

const CACHE_TTL_MS = 60 * 1000; // 60s server memory cache; invalidated immediately on writes
const MAX_QUERY_CACHE_ENTRIES = 64;

export interface GalleryFacetsSnapshot {
  nicheCounts: Record<string, number>;
  colorLibrary: Array<{
    family: ColorFamily;
    swatches: Array<{ hex: string; count: number }>;
    count: number;
  }>;
  total: number;
}

interface GalleryCatalogSnapshot {
  items: ThumbnailItem[];
  byId: Map<string, ThumbnailItem>;
  version: number;
  etag: string;
  builtAt: number;
  allowedMediaKeys: Set<string>;
  facets: GalleryFacetsSnapshot;
  sortedLatest: ThumbnailItem[];
  sortedPopular: ThumbnailItem[];
  queryCache: Map<string, ThumbnailItem[]>;
}

let catalogSnapshot: GalleryCatalogSnapshot | null = null;
let catalogVersionCounter = 1;
let inFlightCatalogLoad: Promise<GalleryCatalogSnapshot> | null = null;

function ensureDataDir() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
  } catch (err) {
    console.warn('Could not create data dir:', err);
  }
}

function readStoredFile(): ThumbnailItem[] {
  ensureDataDir();
  try {
    if (fs.existsSync(THUMBNAILS_FILE)) {
      const raw = fs.readFileSync(THUMBNAILS_FILE, 'utf-8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (err) {
    console.warn('Could not read thumbnails.json:', err);
  }
  return [];
}

function writeStoredFile(items: ThumbnailItem[]): boolean {
  ensureDataDir();
  try {
    fs.writeFileSync(THUMBNAILS_FILE, JSON.stringify(items), 'utf-8');
    return true;
  } catch (err) {
    console.error('Could not write thumbnails.json:', err);
    return false;
  }
}

function readLocalDeletedKeys(): string[] {
  ensureDataDir();
  try {
    if (fs.existsSync(DELETED_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(DELETED_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed.filter((x): x is string => typeof x === 'string');
    }
  } catch {}
  return [];
}

function writeLocalDeletedKeys(keys: string[]): void {
  ensureDataDir();
  try {
    const trimmed = keys.slice(-5000);
    fs.writeFileSync(DELETED_FILE, JSON.stringify(trimmed), 'utf-8');
  } catch (err) {
    console.warn('Could not write deleted.json:', err);
  }
}

async function getDeletedTombstoneSet(): Promise<Set<string>> {
  const set = new Set<string>(readLocalDeletedKeys());
  if (isR2Configured()) {
    try {
      const r2Deleted = await downloadJsonFromR2<string[]>(R2_APP_DATA.DELETED);
      if (Array.isArray(r2Deleted)) {
        for (const k of r2Deleted) {
          if (typeof k === 'string' && k) set.add(k);
        }
      }
    } catch {}
  }
  return set;
}

async function addDeletedTombstones(keys: string[]): Promise<void> {
  const clean = keys.filter(Boolean);
  if (clean.length === 0) return;
  const set = await getDeletedTombstoneSet();
  for (const k of clean) set.add(k);
  const next = Array.from(set);
  writeLocalDeletedKeys(next);
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.DELETED, next).catch(() => {});
  }
}

async function removeDeletedTombstones(keys: string[]): Promise<void> {
  const toRemove = new Set(keys.filter(Boolean));
  if (toRemove.size === 0) return;
  const set = await getDeletedTombstoneSet();
  let changed = false;
  for (const k of toRemove) {
    if (set.delete(k)) changed = true;
  }
  if (!changed) return;
  const next = Array.from(set);
  writeLocalDeletedKeys(next);
  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.DELETED, next).catch(() => {});
  }
}

function computeFacets(rows: ThumbnailItem[]): GalleryFacetsSnapshot {
  const nicheCounts: Record<string, number> = { All: rows.length };
  const byFamily = new Map<ColorFamily, Map<string, number>>();

  for (const row of rows) {
    const seen = new Set<string>();
    if (row.niche) {
      nicheCounts[row.niche] = (nicheCounts[row.niche] || 0) + 1;
      seen.add(row.niche.toLowerCase());
    }
    if (Array.isArray(row.tags)) {
      for (const tag of row.tags) {
        const trimmed = (tag || '').trim();
        const lower = trimmed.toLowerCase();
        if (lower && !seen.has(lower)) {
          nicheCounts[trimmed] = (nicheCounts[trimmed] || 0) + 1;
          seen.add(lower);
        }
      }
    }

    const hexes = Array.isArray(row.colors) ? row.colors : [];
    if (hexes.length > 0) {
      for (const family of familiesForItem({ colors: hexes })) {
        const hex = hexes.find((h: string) => familyOfHex(h) === family) ?? hexes[0];
        if (!byFamily.has(family)) byFamily.set(family, new Map());
        const counts = byFamily.get(family)!;
        counts.set(hex, (counts.get(hex) || 0) + 1);
      }
    }
  }

  const colorLibrary = COLOR_FAMILY_ORDER.flatMap((family) => {
    const counts = byFamily.get(family);
    if (!counts || counts.size === 0) return [];
    const ranked = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    return [
      {
        family,
        swatches: ranked.slice(0, 4).map(([hex, count]) => ({ hex, count })),
        count: ranked.reduce((sum, [, n]) => sum + n, 0),
      },
    ];
  });

  return { nicheCounts, colorLibrary, total: rows.length };
}

function buildSnapshot(items: ThumbnailItem[]): GalleryCatalogSnapshot {
  const version = ++catalogVersionCounter;
  const allowedMediaKeys = new Set<string>();
  const byId = new Map<string, ThumbnailItem>();

  for (const item of items) {
    if (item.id && !byId.has(item.id)) {
      byId.set(item.id, item);
    }
    const k1 = extractR2KeyFromUrl(item.imageUrl);
    if (k1) {
      allowedMediaKeys.add(k1);
      const base = k1.replace(/\.[^/.]+$/, '');
      allowedMediaKeys.add(`small/${base}.webp`);
      allowedMediaKeys.add(`small/${k1}`);
    }
    if (item.thumbSmallUrl) {
      const k2 = extractR2KeyFromUrl(item.thumbSmallUrl);
      if (k2) allowedMediaKeys.add(k2);
    }
  }

  const sortedLatest = [...items].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const sortedPopular = [...items].sort(
    (a, b) => (b.likesCount || 0) - (a.likesCount || 0)
  );

  return {
    items,
    byId,
    version,
    etag: `W/"tf-cat-${version}-${items.length}"`,
    builtAt: Date.now(),
    allowedMediaKeys,
    facets: computeFacets(items),
    sortedLatest,
    sortedPopular,
    queryCache: new Map(),
  };
}

export function invalidateGalleryCache() {
  catalogSnapshot = null;
}

async function loadCatalogSnapshot(options?: {
  forceRefresh?: boolean;
  reconcileBucket?: boolean;
}): Promise<GalleryCatalogSnapshot> {
  const forceRefresh = Boolean(options?.forceRefresh);
  const reconcileBucket = Boolean(options?.reconcileBucket);
  const now = Date.now();

  if (!forceRefresh && !reconcileBucket && catalogSnapshot && now - catalogSnapshot.builtAt < CACHE_TTL_MS) {
    return catalogSnapshot;
  }

  if (inFlightCatalogLoad && !forceRefresh && !reconcileBucket) {
    return inFlightCatalogLoad;
  }

  const runLoad = async (): Promise<GalleryCatalogSnapshot> => {
    const itemsList: ThumbnailItem[] = [];
    const tombstones = await getDeletedTombstoneSet();

    const isTombstoned = (it: Partial<ThumbnailItem>, explicitKey?: string): boolean => {
      if (tombstones.size === 0) return false;
      if (it.id && tombstones.has(it.id)) return true;
      if (it.imageUrl && tombstones.has(it.imageUrl)) return true;
      if (explicitKey && tombstones.has(explicitKey)) return true;
      const fp = extractItemFingerprint(it);
      if (fp && tombstones.has(fp)) return true;
      const rk = it.imageUrl ? extractR2KeyFromUrl(it.imageUrl) : null;
      if (rk && tombstones.has(rk)) return true;
      return false;
    };

    const localItems = readStoredFile();
    for (const item of localItems) {
      if (!isTombstoned(item)) itemsList.push(item);
    }

    let r2CatalogHadItems = false;
    let discoveredNewFromBucket = false;

    if (isR2Configured()) {
      try {
        const r2Items = await downloadJsonFromR2<ThumbnailItem[]>(R2_APP_DATA.THUMBNAILS);
        if (Array.isArray(r2Items) && r2Items.length > 0) {
          r2CatalogHadItems = true;
          for (const item of r2Items) {
            if (item && item.id && item.imageUrl && !isTombstoned(item)) {
              itemsList.push(item);
            }
          }
        }

        // Only perform full R2 ListObjectsV2 bucket scan on explicit sync/reconciliation
        // OR on cold start if both local and R2 JSON catalogs are completely empty.
        if (reconcileBucket || (!r2CatalogHadItems && itemsList.length === 0)) {
          const bucketImages = await listR2ImageFiles();
          if (bucketImages.length > 0) {
            const knownFingerprints = new Set<string>();
            const knownKeys = new Set<string>();
            for (const it of itemsList) {
              knownFingerprints.add(extractItemFingerprint(it));
              const k1 = extractR2KeyFromUrl(it.imageUrl);
              if (k1) knownKeys.add(k1);
              if (it.thumbSmallUrl) {
                const k2 = extractR2KeyFromUrl(it.thumbSmallUrl);
                if (k2) knownKeys.add(k2);
              }
            }

            for (const img of bucketImages) {
              if (knownKeys.has(img.key) || tombstones.has(img.key)) continue;

              const syntheticItem: Partial<ThumbnailItem> = {
                id: `r2-${img.key}`,
                imageUrl: getR2PublicUrl(img.key),
                title: img.key,
              };
              if (isTombstoned(syntheticItem, img.key)) continue;

              const fp = extractItemFingerprint(syntheticItem);
              if (knownFingerprints.has(fp)) continue;

              const rawFilename = img.key.split('/').pop() || img.key;
              const cleanTitle =
                rawFilename
                  .replace(/\.[^/.]+$/, '')
                  .replace(/^thumb_\d+_/i, '')
                  .replace(/^poster_\d+_/i, '')
                  .replace(/[-_]/g, ' ')
                  .trim() || 'Imported R2 Thumbnail';

              const publicUrl = getR2PublicUrl(img.key);
              const syntheticId = `r2-${img.key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

              itemsList.push({
                id: syntheticId,
                title: cleanTitle,
                creator: 'Cloudflare R2',
                imageUrl: publicUrl,
                sourceUrl: publicUrl,
                niche: 'Entertainment',
                styles: ['Minimalist & Clean'],
                tags: ['Cloudflare', 'R2'],
                source: 'r2-storage',
                createdAt: img.lastModified ? img.lastModified.toISOString() : new Date().toISOString(),
                likesCount: 0,
              });
              knownFingerprints.add(fp);
              knownKeys.add(img.key);
              discoveredNewFromBucket = true;
            }
          }
        }
      } catch (err) {
        console.warn('Error syncing with Cloudflare R2 catalog:', err);
      }
    }

    const unifiedDeduped = deduplicateThumbnailItems(itemsList);
    const catalogChanged =
      discoveredNewFromBucket ||
      unifiedDeduped.length !== localItems.length ||
      reconcileBucket;

    if (catalogChanged) {
      writeStoredFile(unifiedDeduped);
      if (isR2Configured() && (discoveredNewFromBucket || reconcileBucket)) {
        uploadJsonToR2(R2_APP_DATA.THUMBNAILS, unifiedDeduped).catch(() => {});
      }
    }

    const snap = buildSnapshot(unifiedDeduped);
    catalogSnapshot = snap;
    return snap;
  };

  const promise = runLoad().finally(() => {
    if (inFlightCatalogLoad === promise) {
      inFlightCatalogLoad = null;
    }
  });
  inFlightCatalogLoad = promise;
  return promise;
}

/**
 * Persist gallery items both locally and to Cloudflare R2 bucket.
 */
export async function saveGalleryItems(itemsToSave: ThumbnailItem[]): Promise<boolean> {
  let current = readStoredFile();
  if (current.length === 0 && isR2Configured()) {
    try {
      const r2Existing = await downloadJsonFromR2<ThumbnailItem[]>(R2_APP_DATA.THUMBNAILS);
      if (Array.isArray(r2Existing) && r2Existing.length > 0) {
        current = r2Existing;
      }
    } catch {}
  }
  const combined = deduplicateThumbnailItems([...itemsToSave, ...current]);
  const localOk = writeStoredFile(combined);
  invalidateGalleryCache();

  const resurrectKeys: string[] = [];
  for (const it of itemsToSave) {
    if (it.id) resurrectKeys.push(it.id);
    if (it.imageUrl) resurrectKeys.push(it.imageUrl);
    resurrectKeys.push(extractItemFingerprint(it));
    const rk = extractR2KeyFromUrl(it.imageUrl);
    if (rk) resurrectKeys.push(rk);
  }
  await removeDeletedTombstones(resurrectKeys).catch(() => {});

  let r2Ok = true;
  if (isR2Configured()) {
    try {
      r2Ok = await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, combined);
    } catch (err) {
      r2Ok = false;
      console.warn('Failed to sync thumbnails to Cloudflare R2:', err);
    }
  }

  return localOk && r2Ok;
}

export interface ExtendedGalleryMetadataPatch {
  title?: string;
  creator?: string;
  viewsEstimate?: string;
  niche?: string;
  tags?: string[];
  styles?: ThumbnailItem['styles'];
  ocrText?: string;
  searchKeywords?: string;
  breakdownNotes?: string;
  isFavorite?: boolean;
  emotion?: ThumbnailItem['emotion'] | null;
}

function sanitizeTagsList(tags: unknown): string[] | undefined {
  if (!Array.isArray(tags)) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags.slice(0, 30)) {
    if (typeof raw !== 'string') continue;
    const t = raw.trim().slice(0, 60);
    if (!t) continue;
    const lower = t.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(t);
  }
  return out;
}

function sanitizeStylesList(styles: unknown): ThumbnailItem['styles'] | undefined {
  if (!Array.isArray(styles)) return undefined;
  const out: ThumbnailItem['styles'] = [];
  const seen = new Set<string>();
  for (const raw of styles.slice(0, 15)) {
    if (typeof raw !== 'string') continue;
    const s = raw.trim().slice(0, 80) as ThumbnailItem['styles'][number];
    if (!s || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

export async function updateGalleryItemMetadata(
  target: { id?: string; imageUrl?: string },
  updates: ExtendedGalleryMetadataPatch
): Promise<ThumbnailItem | null> {
  const cleanTitle =
    typeof updates.title === 'string' ? updates.title.trim().slice(0, 180) : undefined;
  const cleanCreator =
    typeof updates.creator === 'string' ? updates.creator.trim().slice(0, 100) : undefined;
  let cleanViews: string | undefined;
  if (typeof updates.viewsEstimate === 'string') {
    const raw = updates.viewsEstimate.trim();
    cleanViews = raw ? formatShortViews(raw) || raw.slice(0, 32) : '';
  }
  const cleanNiche =
    typeof updates.niche === 'string' ? updates.niche.trim().slice(0, 60) : undefined;
  const cleanTags = sanitizeTagsList(updates.tags);
  const cleanStyles = sanitizeStylesList(updates.styles);
  const cleanOcr =
    typeof updates.ocrText === 'string' ? updates.ocrText.trim().slice(0, 2000) : undefined;
  const cleanSearchKeywords =
    typeof updates.searchKeywords === 'string'
      ? updates.searchKeywords.trim().slice(0, 2000)
      : undefined;
  const cleanNotes =
    typeof updates.breakdownNotes === 'string'
      ? updates.breakdownNotes.trim().slice(0, 4000)
      : undefined;
  const cleanFavorite =
    typeof updates.isFavorite === 'boolean' ? updates.isFavorite : undefined;
  const cleanEmotion =
    updates.emotion === null
      ? null
      : typeof updates.emotion === 'string'
        ? (updates.emotion.trim().slice(0, 40) as ThumbnailItem['emotion'])
        : undefined;

  if (
    cleanTitle === undefined &&
    cleanCreator === undefined &&
    cleanViews === undefined &&
    cleanNiche === undefined &&
    cleanTags === undefined &&
    cleanStyles === undefined &&
    cleanOcr === undefined &&
    cleanSearchKeywords === undefined &&
    cleanNotes === undefined &&
    cleanFavorite === undefined &&
    cleanEmotion === undefined
  ) {
    return null;
  }
  if (cleanTitle !== undefined && !cleanTitle) {
    return null;
  }

  const applyPatch = (it: ThumbnailItem): ThumbnailItem => {
    const nextItem: ThumbnailItem = { ...it, updatedAt: new Date().toISOString() };
    if (cleanTitle !== undefined) nextItem.title = cleanTitle;
    if (cleanCreator !== undefined) nextItem.creator = cleanCreator || undefined;
    if (cleanViews !== undefined) nextItem.viewsEstimate = cleanViews || undefined;
    if (cleanNiche !== undefined) nextItem.niche = cleanNiche;
    if (cleanTags !== undefined) nextItem.tags = cleanTags;
    if (cleanStyles !== undefined) nextItem.styles = cleanStyles;
    if (cleanOcr !== undefined) nextItem.ocrText = cleanOcr || undefined;
    if (cleanSearchKeywords !== undefined) nextItem.searchKeywords = cleanSearchKeywords || undefined;
    if (cleanNotes !== undefined) nextItem.breakdownNotes = cleanNotes || undefined;
    if (cleanFavorite !== undefined) nextItem.isFavorite = cleanFavorite;
    if (cleanEmotion !== undefined) {
      nextItem.emotion = cleanEmotion || undefined;
    }
    return nextItem;
  };

  const current = readStoredFile();
  let updatedRecord: ThumbnailItem | null = null;
  const next = current.map((it) => {
    const matches =
      (target.id && it.id === target.id) ||
      (target.imageUrl && it.imageUrl === target.imageUrl);
    if (matches) {
      updatedRecord = applyPatch(it);
      return updatedRecord;
    }
    return it;
  });

  if (!updatedRecord) {
    const live = await getAllGalleryItems(true);
    const syncedNext = live.map((it) => {
      const matches =
        (target.id && it.id === target.id) ||
        (target.imageUrl && it.imageUrl === target.imageUrl);
      if (matches) {
        updatedRecord = applyPatch(it);
        return updatedRecord;
      }
      return it;
    });
    if (!updatedRecord) return null;
    writeStoredFile(syncedNext);
    invalidateGalleryCache();
    if (isR2Configured()) {
      await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, syncedNext).catch(() => {});
    }
    return updatedRecord;
  }

  writeStoredFile(next);
  invalidateGalleryCache();
  if (isR2Configured()) {
    try {
      await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, next);
    } catch (err) {
      console.warn('Failed to sync updated metadata to Cloudflare R2:', err);
    }
  }
  return updatedRecord;
}

export async function updateGalleryItemTitle(
  target: { id?: string; imageUrl?: string },
  newTitle: string
): Promise<ThumbnailItem | null> {
  return updateGalleryItemMetadata(target, { title: newTitle });
}

export interface YouTubeGalleryMetadataPatch {
  title?: string;
  creator?: string;
  viewsEstimate?: string;
  publishedTime?: string;
  ytMetaSource?: 'youtube-api-v3' | 'scrape';
  ytMetaUpdatedAt?: string;
}

/**
 * Atomically applies fetched YouTube Data API v3 metadata updates across
 * matching YouTube items in a single local + Cloudflare R2 write.
 * Non-YouTube items remain completely untouched.
 */
export async function updateGalleryYouTubeMetadataBatch(
  patchesById: Map<string, YouTubeGalleryMetadataPatch>
): Promise<{ updatedCount: number }> {
  if (!patchesById || patchesById.size === 0) {
    return { updatedCount: 0 };
  }

  const current = await getAllGalleryItems(true);
  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  const next = current.map((item) => {
    const patch = patchesById.get(item.id);
    if (!patch) return item;

    let changed = false;
    const nextItem: ThumbnailItem = { ...item };

    if (
      patch.title &&
      !isPlaceholderTitle(patch.title) &&
      isPlaceholderTitle(item.title)
    ) {
      nextItem.title = patch.title.trim().slice(0, 180);
      changed = true;
    }

    if (
      patch.creator &&
      !isPlaceholderCreator(patch.creator) &&
      isPlaceholderCreator(item.creator)
    ) {
      nextItem.creator = patch.creator.trim().slice(0, 100);
      changed = true;
    }

    if (patch.viewsEstimate) {
      const normalizedViews =
        formatShortViews(patch.viewsEstimate) || patch.viewsEstimate.trim().slice(0, 32);
      if (normalizedViews && normalizedViews !== item.viewsEstimate) {
        nextItem.viewsEstimate = normalizedViews;
        changed = true;
      }
    }

    if (patch.publishedTime && patch.publishedTime !== item.publishedTime) {
      nextItem.publishedTime = patch.publishedTime.trim().slice(0, 60);
      const exactLabel = formatPublishedExactDate(nextItem.publishedTime) || nextItem.publishedTime;
      if (typeof item.breakdownNotes === 'string' && /Published:\s*/i.test(item.breakdownNotes)) {
        nextItem.breakdownNotes = item.breakdownNotes.replace(
          /Published:\s*[^|\n]+/i,
          `Published: ${exactLabel}`
        );
      }
      changed = true;
    }

    if (patch.ytMetaSource && patch.ytMetaSource !== item.ytMetaSource) {
      nextItem.ytMetaSource = patch.ytMetaSource;
      changed = true;
    }

    if (changed) {
      nextItem.ytMetaUpdatedAt = patch.ytMetaUpdatedAt || nowIso;
      nextItem.updatedAt = nowIso;
      updatedCount++;
      return nextItem;
    }

    return item;
  });

  if (updatedCount > 0) {
    writeStoredFile(next);
    invalidateGalleryCache();
    if (isR2Configured()) {
      await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, next).catch((err) => {
        console.warn('Failed to sync YouTube batch updates to Cloudflare R2:', err);
      });
    }
  }

  return { updatedCount };
}

/**
 * Delete a thumbnail item from both local storage and Cloudflare R2 bucket.
 */
export async function deleteGalleryItem(
  idOrUrl?: string,
  targetImageUrl?: string,
  targetR2Key?: string
): Promise<{ success: boolean; storageDeleted: boolean; deletedCount: number }> {
  const current = readStoredFile();
  const idToMatch = idOrUrl?.trim();
  const urlToMatch = (targetImageUrl || idOrUrl)?.trim();

  const targetFp = (idToMatch || urlToMatch)
    ? extractItemFingerprint({ id: idToMatch, imageUrl: urlToMatch, sourceUrl: urlToMatch })
    : '';

  const matchedItems: ThumbnailItem[] = [];
  const remainingItems: ThumbnailItem[] = [];

  for (const it of current) {
    const isIdMatch = Boolean(idToMatch && it.id === idToMatch);
    const isUrlMatch = Boolean(urlToMatch && (it.imageUrl === urlToMatch || it.sourceUrl === urlToMatch));
    const isFpMatch = Boolean(targetFp && extractItemFingerprint(it) === targetFp);
    const isKeyMatch = Boolean(
      targetR2Key &&
        (extractR2KeyFromUrl(it.imageUrl) === targetR2Key ||
          (it.thumbSmallUrl && extractR2KeyFromUrl(it.thumbSmallUrl) === targetR2Key))
    );

    if (isIdMatch || isUrlMatch || isFpMatch || isKeyMatch) {
      matchedItems.push(it);
    } else {
      remainingItems.push(it);
    }
  }

  const ok = writeStoredFile(remainingItems);
  invalidateGalleryCache();

  const tombstoneKeys: string[] = [];
  if (idToMatch) tombstoneKeys.push(idToMatch);
  if (urlToMatch) tombstoneKeys.push(urlToMatch);
  if (targetR2Key) tombstoneKeys.push(targetR2Key);
  if (targetFp) tombstoneKeys.push(targetFp);
  for (const m of matchedItems) {
    if (m.id) tombstoneKeys.push(m.id);
    if (m.imageUrl) tombstoneKeys.push(m.imageUrl);
    tombstoneKeys.push(extractItemFingerprint(m));
    const mk = extractR2KeyFromUrl(m.imageUrl);
    if (mk) tombstoneKeys.push(mk);
  }
  await addDeletedTombstones(tombstoneKeys).catch(() => {});

  const keysToDelete = new Set<string>();
  if (targetR2Key) keysToDelete.add(targetR2Key);
  if (urlToMatch) {
    const k = extractR2KeyFromUrl(urlToMatch);
    if (k) keysToDelete.add(k);
  }

  for (const m of matchedItems) {
    const k1 = extractR2KeyFromUrl(m.imageUrl);
    if (k1) keysToDelete.add(k1);
    if (m.thumbSmallUrl) {
      const k2 = extractR2KeyFromUrl(m.thumbSmallUrl);
      if (k2) keysToDelete.add(k2);
    }
    if (m.sourceUrl) {
      const k3 = extractR2KeyFromUrl(m.sourceUrl);
      if (k3) keysToDelete.add(k3);
    }
  }

  const derivedKeys = Array.from(keysToDelete);
  for (const k of derivedKeys) {
    if (!k.startsWith('small/')) {
      const baseName = k.split('/').pop()?.replace(/\.[^/.]+$/, '');
      if (baseName) {
        keysToDelete.add(`small/${baseName}.webp`);
        keysToDelete.add(`small/${k}`);
      }
    }
  }

  let storageDeleted = false;
  if (isR2Configured() && keysToDelete.size > 0) {
    try {
      for (const key of keysToDelete) {
        const deleted = await deleteFromR2(key);
        if (deleted) storageDeleted = true;
      }
    } catch (err) {
      console.warn('Failed to delete storage objects from Cloudflare R2:', err);
    }
  }

  if (isR2Configured()) {
    try {
      await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, remainingItems);
    } catch (err) {
      console.warn('Failed to sync updated catalog to Cloudflare R2:', err);
    }
  }

  return {
    success: ok,
    storageDeleted,
    deletedCount: matchedItems.length,
  };
}

/**
 * Reconcile and synchronize all thumbnails from Cloudflare R2 bucket.
 */
export async function syncGalleryWithR2(): Promise<{ totalCount: number; newFromBucket: number }> {
  invalidateGalleryCache();
  const snap = await loadCatalogSnapshot({ forceRefresh: true, reconcileBucket: true });
  return {
    totalCount: snap.items.length,
    newFromBucket: 0,
  };
}

export async function getAllGalleryItems(forceRefresh = false): Promise<ThumbnailItem[]> {
  const snap = await loadCatalogSnapshot({ forceRefresh, reconcileBucket: false });
  return snap.items;
}

export async function getAllowedMediaKeys(): Promise<Set<string>> {
  const snap = await loadCatalogSnapshot();
  return snap.allowedMediaKeys;
}

export async function getGalleryFacetsSnapshot(): Promise<{
  facets: GalleryFacetsSnapshot;
  etag: string;
}> {
  const snap = await loadCatalogSnapshot();
  return { facets: snap.facets, etag: snap.etag };
}

export async function getGalleryItemById(id: string): Promise<ThumbnailItem | null> {
  if (!id) return null;
  const snap = await loadCatalogSnapshot({ forceRefresh: false, reconcileBucket: false });
  return snap.byId.get(id) ?? null;
}

export async function getGalleryItemsByIds(
  ids: string[],
  options?: { projected?: boolean }
): Promise<ThumbnailItem[]> {
  if (!Array.isArray(ids) || ids.length === 0) return [];
  const snap = await loadCatalogSnapshot({ forceRefresh: false, reconcileBucket: false });
  const projected = Boolean(options?.projected);
  const seen = new Set<string>();
  const resolved: ThumbnailItem[] = [];

  for (const rawId of ids) {
    const id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const item = snap.byId.get(id);
    if (item) {
      resolved.push(projected ? projectGalleryItem(item) : item);
    }
  }

  return resolved;
}

export async function bulkUpdateGalleryItems(
  ids: string[],
  patch: {
    niche?: string;
    creator?: string;
    addTags?: string[];
    removeTags?: string[];
    styles?: ThumbnailItem['styles'];
    isFavorite?: boolean;
  }
): Promise<{ updatedItems: ThumbnailItem[]; notFoundIds: string[] }> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 100);
  if (uniqueIds.length === 0) {
    return { updatedItems: [], notFoundIds: [] };
  }

  const current = await getAllGalleryItems(true);
  const targetSet = new Set(uniqueIds);
  const foundSet = new Set<string>();
  const updatedItems: ThumbnailItem[] = [];

  const cleanNiche = typeof patch.niche === 'string' ? patch.niche.trim().slice(0, 60) : undefined;
  const cleanCreator = typeof patch.creator === 'string' ? patch.creator.trim().slice(0, 100) : undefined;
  const addTags = sanitizeTagsList(patch.addTags) || [];
  const removeSet = new Set((patch.removeTags || []).map((t) => t.trim().toLowerCase()).filter(Boolean));
  const cleanStyles = sanitizeStylesList(patch.styles);
  const nowIso = new Date().toISOString();

  const next = current.map((it) => {
    if (!targetSet.has(it.id)) return it;
    foundSet.add(it.id);
    const nextItem: ThumbnailItem = { ...it, updatedAt: nowIso };
    if (cleanNiche !== undefined) nextItem.niche = cleanNiche;
    if (cleanCreator !== undefined) nextItem.creator = cleanCreator || undefined;
    if (cleanStyles !== undefined) nextItem.styles = cleanStyles;
    if (typeof patch.isFavorite === 'boolean') nextItem.isFavorite = patch.isFavorite;

    if (addTags.length > 0 || removeSet.size > 0) {
      const existing = Array.isArray(it.tags) ? it.tags : [];
      const merged = existing.filter((t) => !removeSet.has(t.trim().toLowerCase()));
      const seen = new Set(merged.map((t) => t.trim().toLowerCase()));
      for (const tag of addTags) {
        if (!seen.has(tag.toLowerCase())) {
          merged.push(tag);
          seen.add(tag.toLowerCase());
        }
      }
      nextItem.tags = merged.slice(0, 30);
    }

    updatedItems.push(nextItem);
    return nextItem;
  });

  if (updatedItems.length > 0) {
    writeStoredFile(next);
    invalidateGalleryCache();
    if (isR2Configured()) {
      await uploadJsonToR2(R2_APP_DATA.THUMBNAILS, next).catch(() => {});
    }
  }

  const notFoundIds = uniqueIds.filter((id) => !foundSet.has(id));
  return { updatedItems, notFoundIds };
}

function readLocalTrash(): ThumbnailItem[] {
  ensureDataDir();
  try {
    if (fs.existsSync(TRASH_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(TRASH_FILE, 'utf-8'));
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {}
  return [];
}

function writeLocalTrash(items: ThumbnailItem[]): boolean {
  ensureDataDir();
  try {
    fs.writeFileSync(TRASH_FILE, JSON.stringify(items), 'utf-8');
    return true;
  } catch (err) {
    console.warn('Could not write trash.json:', err);
    return false;
  }
}

export async function getTrashedThumbnails(): Promise<ThumbnailItem[]> {
  let items = readLocalTrash();
  if (isR2Configured()) {
    try {
      const r2Trash = await downloadJsonFromR2<ThumbnailItem[]>(R2_APP_DATA.TRASH);
      if (Array.isArray(r2Trash)) {
        const merged = deduplicateThumbnailItems([...r2Trash, ...items]);
        if (merged.length !== items.length) {
          writeLocalTrash(merged);
        }
        items = merged;
      }
    } catch {}
  }
  return items.sort(
    (a, b) =>
      new Date(b.trashedAt || b.createdAt).getTime() -
      new Date(a.trashedAt || a.createdAt).getTime()
  );
}

export async function moveThumbnailsToTrash(
  ids: string[],
  trashedBy: string
): Promise<{ trashedItems: ThumbnailItem[]; notFoundIds: string[] }> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 100);
  if (uniqueIds.length === 0) return { trashedItems: [], notFoundIds: [] };

  const current = await getAllGalleryItems(true);
  const existingTrash = await getTrashedThumbnails();
  const targetSet = new Set(uniqueIds);
  const nowIso = new Date().toISOString();

  const remaining: ThumbnailItem[] = [];
  const newlyTrashed: ThumbnailItem[] = [];
  const foundSet = new Set<string>();
  const tombstoneKeys: string[] = [];

  for (const item of current) {
    if (targetSet.has(item.id)) {
      foundSet.add(item.id);
      const trashedItem: ThumbnailItem = {
        ...item,
        trashedAt: nowIso,
        trashedBy,
        updatedAt: nowIso,
      };
      newlyTrashed.push(trashedItem);
      if (item.id) tombstoneKeys.push(item.id);
      if (item.imageUrl) tombstoneKeys.push(item.imageUrl);
      tombstoneKeys.push(extractItemFingerprint(item));
      const rk = extractR2KeyFromUrl(item.imageUrl);
      if (rk) tombstoneKeys.push(rk);
    } else {
      remaining.push(item);
    }
  }

  if (newlyTrashed.length > 0) {
    const nextTrash = deduplicateThumbnailItems([...newlyTrashed, ...existingTrash]);
    writeStoredFile(remaining);
    writeLocalTrash(nextTrash);
    invalidateGalleryCache();
    await addDeletedTombstones(tombstoneKeys).catch(() => {});

    if (isR2Configured()) {
      await Promise.all([
        uploadJsonToR2(R2_APP_DATA.THUMBNAILS, remaining).catch(() => {}),
        uploadJsonToR2(R2_APP_DATA.TRASH, nextTrash).catch(() => {}),
      ]);
    }
  }

  return {
    trashedItems: newlyTrashed,
    notFoundIds: uniqueIds.filter((id) => !foundSet.has(id)),
  };
}

export async function restoreThumbnailsFromTrash(
  ids: string[]
): Promise<{ restoredItems: ThumbnailItem[]; notFoundIds: string[] }> {
  const uniqueIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean))).slice(0, 100);
  if (uniqueIds.length === 0) return { restoredItems: [], notFoundIds: [] };

  const currentTrash = await getTrashedThumbnails();
  const targetSet = new Set(uniqueIds);
  const remainingTrash: ThumbnailItem[] = [];
  const toRestore: ThumbnailItem[] = [];
  const foundSet = new Set<string>();
  const resurrectKeys: string[] = [];

  for (const item of currentTrash) {
    if (targetSet.has(item.id)) {
      foundSet.add(item.id);
      const clean: ThumbnailItem = { ...item, updatedAt: new Date().toISOString() };
      delete clean.trashedAt;
      delete clean.trashedBy;
      toRestore.push(clean);

      if (clean.id) resurrectKeys.push(clean.id);
      if (clean.imageUrl) resurrectKeys.push(clean.imageUrl);
      resurrectKeys.push(extractItemFingerprint(clean));
      const rk = extractR2KeyFromUrl(clean.imageUrl);
      if (rk) resurrectKeys.push(rk);
    } else {
      remainingTrash.push(item);
    }
  }

  if (toRestore.length > 0) {
    await removeDeletedTombstones(resurrectKeys).catch(() => {});
    await saveGalleryItems(toRestore);
    writeLocalTrash(remainingTrash);
    if (isR2Configured()) {
      await uploadJsonToR2(R2_APP_DATA.TRASH, remainingTrash).catch(() => {});
    }
  }

  return {
    restoredItems: toRestore,
    notFoundIds: uniqueIds.filter((id) => !foundSet.has(id)),
  };
}

export async function findDuplicateThumbnails(): Promise<{
  totalChecked: number;
  duplicateGroups: Array<{
    reason: 'fingerprint' | 'imageUrl' | 'imageHash' | 'title_creator';
    key: string;
    items: Array<{ id: string; title: string; creator?: string; imageUrl: string; createdAt: string }>;
  }>;
}> {
  const items = await getAllGalleryItems(false);
  const byFingerprint = new Map<string, ThumbnailItem[]>();
  const byImageUrl = new Map<string, ThumbnailItem[]>();
  const byHash = new Map<string, ThumbnailItem[]>();
  const byTitleCreator = new Map<string, ThumbnailItem[]>();

  for (const item of items) {
    const fp = extractItemFingerprint(item);
    if (fp) {
      const list = byFingerprint.get(fp) || [];
      list.push(item);
      byFingerprint.set(fp, list);
    }
    if (item.imageUrl) {
      const u = item.imageUrl.trim().toLowerCase();
      const list = byImageUrl.get(u) || [];
      list.push(item);
      byImageUrl.set(u, list);
    }
    if (item.imageHash) {
      const list = byHash.get(item.imageHash) || [];
      list.push(item);
      byHash.set(item.imageHash, list);
    }
    const cleanTitle = (item.title || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const cleanCreator = (item.creator || '').trim().toLowerCase();
    if (cleanTitle && cleanTitle !== 'thumbnail' && cleanTitle !== 'youtube video') {
      const tcKey = `${cleanTitle}::${cleanCreator}`;
      const list = byTitleCreator.get(tcKey) || [];
      list.push(item);
      byTitleCreator.set(tcKey, list);
    }
  }

  const seenGroupIds = new Set<string>();
  const duplicateGroups: Array<{
    reason: 'fingerprint' | 'imageUrl' | 'imageHash' | 'title_creator';
    key: string;
    items: Array<{ id: string; title: string; creator?: string; imageUrl: string; createdAt: string }>;
  }> = [];

  const pushGroups = (
    reason: 'fingerprint' | 'imageUrl' | 'imageHash' | 'title_creator',
    map: Map<string, ThumbnailItem[]>
  ) => {
    for (const [key, list] of map.entries()) {
      if (list.length < 2) continue;
      const sig = list.map((i) => i.id).sort().join('|');
      if (seenGroupIds.has(sig)) continue;
      seenGroupIds.add(sig);
      duplicateGroups.push({
        reason,
        key,
        items: list.map((i) => ({
          id: i.id,
          title: i.title,
          creator: i.creator,
          imageUrl: i.imageUrl,
          createdAt: i.createdAt,
        })),
      });
    }
  };

  pushGroups('imageHash', byHash);
  pushGroups('imageUrl', byImageUrl);
  pushGroups('fingerprint', byFingerprint);
  pushGroups('title_creator', byTitleCreator);

  return {
    totalChecked: items.length,
    duplicateGroups: duplicateGroups.slice(0, 100),
  };
}

export async function getGalleryAndStorageStats() {
  const [snap, trashed] = await Promise.all([loadCatalogSnapshot(), getTrashedThumbnails()]);

  let thumbnailsCount = 0;
  let postersCount = 0;
  let favoritesCount = 0;
  const creatorCounts = new Map<string, number>();

  for (const item of snap.items) {
    if (item.kind === 'poster') postersCount++;
    else thumbnailsCount++;
    if (item.isFavorite) favoritesCount++;
    if (item.creator) {
      creatorCounts.set(item.creator, (creatorCounts.get(item.creator) || 0) + 1);
    }
  }

  let localDataBytes = 0;
  const localFiles: Array<{ name: string; bytes: number }> = [];
  try {
    if (fs.existsSync(DATA_DIR)) {
      for (const entry of fs.readdirSync(DATA_DIR)) {
        const full = path.join(DATA_DIR, entry);
        try {
          const st = fs.statSync(full);
          if (st.isFile()) {
            localDataBytes += st.size;
            localFiles.push({ name: entry, bytes: st.size });
          }
        } catch {}
      }
    }
  } catch {}

  const r2Configured = isR2Configured();
  let r2Summary: { configured: boolean; objectCount?: number; totalBytes?: number } = {
    configured: r2Configured,
  };
  if (r2Configured) {
    try {
      const files = await listR2ImageFiles();
      r2Summary = {
        configured: true,
        objectCount: files.length,
        totalBytes: files.reduce((acc, f) => acc + (f.size || 0), 0),
      };
    } catch {
      r2Summary = { configured: true };
    }
  }

  const topCreators = Array.from(creatorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 15)
    .map(([creator, count]) => ({ creator, count }));

  return {
    totalItems: snap.items.length,
    thumbnailsCount,
    postersCount,
    favoritesCount,
    trashCount: trashed.length,
    facets: snap.facets,
    topCreators,
    storage: {
      provider: r2Configured ? 'cloudflare-r2' : 'local-filesystem',
      r2: r2Summary,
      localDataBytes,
      localFiles,
    },
  };
}

function seededShuffle<T>(array: T[], seed: number): T[] {
  const arr = [...array];
  if (arr.length <= 1) return arr;
  let s = (seed || 123456789) >>> 0;
  const random = () => {
    let t = (s += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function matchesSearch(item: ThumbnailItem, needle: string): boolean {
  return doesThumbnailMatchSearch(item, needle);
}

/**
 * Lightweight projection for gallery feeds: omits heavy unused text blobs
 * (like breakdownNotes/ocrText) while preserving every UI/modal field.
 */
function projectGalleryItem(item: ThumbnailItem): ThumbnailItem {
  return {
    id: item.id,
    kind: item.kind,
    title: item.title,
    creator: item.creator,
    imageUrl: item.imageUrl,
    thumbSmallUrl: item.thumbSmallUrl,
    sourceUrl: item.sourceUrl,
    niche: item.niche,
    styles: item.styles,
    tags: item.tags,
    searchKeywords: item.searchKeywords,
    width: item.width,
    height: item.height,
    viewsEstimate: item.viewsEstimate,
    publishedTime: item.publishedTime,
    ytMetaSource: item.ytMetaSource,
    ytMetaUpdatedAt: item.ytMetaUpdatedAt,
    source: item.source,
    createdAt: item.createdAt,
    updatedAt: item.updatedAt,
    likesCount: item.likesCount,
    isFavorite: item.isFavorite,
  };
}

export async function queryGalleryPage(params: {
  search: string;
  niche: string;
  styles: string[];
  colors: ColorFamily[];
  sort: 'latest' | 'popular' | 'random';
  seed: number;
  page: number;
  pageSize: number;
  cursor?: number;
  creator?: string;
  favoritesOnly?: boolean;
  kind?: 'thumbnail' | 'poster';
}): Promise<{
  items: ThumbnailItem[];
  total: number;
  page: number;
  pageSize: number;
  nextCursor: number | null;
  etag: string;
}> {
  const snap = await loadCatalogSnapshot();
  const {
    search,
    niche,
    styles,
    colors,
    sort,
    seed,
    page,
    pageSize,
    cursor,
    creator,
    favoritesOnly,
    kind,
  } = params;

  const cacheKey = `${niche}|${styles.join(',')}|${colors.join(',')}|${search}|${creator || ''}|${favoritesOnly ? 1 : 0}|${kind || ''}|${sort}|${sort === 'random' ? seed : 0}`;
  let ordered = snap.queryCache.get(cacheKey);

  if (!ordered) {
    // Start from pre-sorted base list to avoid re-sorting on every query
    let base: ThumbnailItem[];
    if (sort === 'popular') {
      base = snap.sortedPopular;
    } else if (sort === 'latest') {
      base = snap.sortedLatest;
    } else {
      base = snap.items;
    }

    let filtered = base;
    if (kind === 'poster') {
      filtered = filtered.filter((item) => item.kind === 'poster');
    } else if (kind === 'thumbnail') {
      filtered = filtered.filter((item) => item.kind !== 'poster');
    }

    if (favoritesOnly) {
      filtered = filtered.filter((item) => Boolean(item.isFavorite));
    }

    if (creator) {
      const lowerCreator = creator.trim().toLowerCase();
      filtered = filtered.filter((item) => (item.creator || '').toLowerCase().includes(lowerCreator));
    }

    if (niche && niche !== 'All') {
      const lowerNiche = niche.toLowerCase();
      filtered = filtered.filter(
        (item) =>
          (item.niche || '').toLowerCase() === lowerNiche ||
          (item.tags || []).some((t) => (t || '').toLowerCase() === lowerNiche)
      );
    }

    if (styles.length > 0) {
      filtered = filtered.filter((item) =>
        (item.styles || []).some((st) => styles.includes(st))
      );
    }

    if (search) {
      const needle = search.toLowerCase();
      filtered = filtered.filter((item) => matchesSearch(item, needle));
    }

    if (colors.length > 0) {
      filtered = filtered.filter((item) =>
        familiesFromHexes(item.colors || []).some((family) => colors.includes(family))
      );
    }

    ordered = sort === 'random' ? seededShuffle(filtered, seed) : filtered;

    // Bounded LRU-style eviction
    if (snap.queryCache.size >= MAX_QUERY_CACHE_ENTRIES) {
      const oldestKey = snap.queryCache.keys().next().value;
      if (oldestKey !== undefined) snap.queryCache.delete(oldestKey);
    }
    snap.queryCache.set(cacheKey, ordered);
  } else {
    // Refresh recency
    snap.queryCache.delete(cacheKey);
    snap.queryCache.set(cacheKey, ordered);
  }

  const total = ordered.length;
  const from = typeof cursor === 'number' && cursor >= 0 ? cursor : page * pageSize;
  const pageItems = ordered.slice(from, from + pageSize).map(projectGalleryItem);
  const nextOffset = from + pageItems.length;
  const nextCursor = nextOffset < total ? nextOffset : null;

  return {
    items: pageItems,
    total,
    page,
    pageSize,
    nextCursor,
    etag: `W/"tf-q-${snap.version}-${page}-${from}-${total}-${sort}-${seed}"`,
  };
}
