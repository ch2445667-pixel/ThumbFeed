import fs from 'node:fs';
import path from 'node:path';
import { downloadJsonFromR2, uploadJsonToR2, isR2Configured, R2_APP_DATA } from './r2';
import { getAllGalleryItems, deleteGalleryItem, saveGalleryItems, invalidateGalleryCache } from './galleryService';

const DATA_DIR = path.join(process.cwd(), 'data');
const CATEGORIES_FILE_PATH = path.join(DATA_DIR, 'categories.json');
const CATEGORIES_CACHE_TTL_MS = 60 * 1000;

export const DEFAULT_CATEGORIES = [
  'IRL',
  'Business',
  'Tech',
  'Entertainment',
  'Gaming',
  'Sports',
  'Documentary',
  'Educational',
  'Podcast',
  'Interviews',
  'Football',
  'Mindset',
  'Self-Improvement',
  'Lifestyle',
  'Entrepreneurship',
  'Geopolitics',
  'Military',
  'Psychology',
  'Soccer',
  'Video Games',
  'Vlog',
];

let cachedCategories: string[] | null = null;
let cachedAt = 0;
let cacheVersion = 1;
let inFlightCategoriesLoad: Promise<string[]> | null = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

export function sanitizeCategories(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of input.slice(0, 120)) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, 60);
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (lower === 'all' || seen.has(lower)) continue;
    seen.add(lower);
    clean.push(trimmed);
  }
  return clean;
}

function readLocalCategories(): string[] {
  try {
    ensureDataDir();
    if (fs.existsSync(CATEGORIES_FILE_PATH)) {
      const content = fs.readFileSync(CATEGORIES_FILE_PATH, 'utf-8');
      const parsed = JSON.parse(content);
      if (Array.isArray(parsed)) return sanitizeCategories(parsed);
    }
  } catch (err) {
    console.warn('Could not read local categories.json:', err);
  }
  return DEFAULT_CATEGORIES;
}

function writeLocalCategories(categories: string[]): void {
  try {
    ensureDataDir();
    fs.writeFileSync(CATEGORIES_FILE_PATH, JSON.stringify(categories), 'utf-8');
  } catch (err) {
    console.warn('Could not write local categories.json:', err);
  }
}

export async function getCategoriesCached(forceRefresh = false): Promise<{
  categories: string[];
  etag: string;
}> {
  const now = Date.now();
  if (!forceRefresh && cachedCategories && now - cachedAt < CATEGORIES_CACHE_TTL_MS) {
    return {
      categories: cachedCategories,
      etag: `W/"tf-cats-${cacheVersion}-${cachedCategories.length}"`,
    };
  }

  if (inFlightCategoriesLoad && !forceRefresh) {
    const categories = await inFlightCategoriesLoad;
    return {
      categories,
      etag: `W/"tf-cats-${cacheVersion}-${categories.length}"`,
    };
  }

  const runLoad = async (): Promise<string[]> => {
    let categories = readLocalCategories();

    if (isR2Configured()) {
      try {
        const r2Categories = await downloadJsonFromR2<string[]>(R2_APP_DATA.CATEGORIES);
        if (Array.isArray(r2Categories)) {
          categories = sanitizeCategories(r2Categories);
          writeLocalCategories(categories);
        }
      } catch (err) {
        console.warn('Failed to sync categories with Cloudflare R2:', err);
      }
    }

    cachedCategories = categories;
    cachedAt = Date.now();
    cacheVersion++;
    return categories;
  };

  const promise = runLoad().finally(() => {
    if (inFlightCategoriesLoad === promise) {
      inFlightCategoriesLoad = null;
    }
  });
  inFlightCategoriesLoad = promise;
  const categories = await promise;
  return {
    categories,
    etag: `W/"tf-cats-${cacheVersion}-${categories.length}"`,
  };
}

export async function saveCategoriesList(rawCategories: unknown[]): Promise<string[]> {
  const categories = sanitizeCategories(rawCategories);
  writeLocalCategories(categories);
  cachedCategories = categories;
  cachedAt = Date.now();
  cacheVersion++;

  if (isR2Configured()) {
    await uploadJsonToR2(R2_APP_DATA.CATEGORIES, categories).catch(() => {});
  }
  return categories;
}

export async function addCategoryToList(name: string): Promise<{ categories: string[]; added: boolean }> {
  const clean = name.trim().slice(0, 60);
  if (!clean || clean.toLowerCase() === 'all') {
    const { categories } = await getCategoriesCached();
    return { categories, added: false };
  }
  const { categories } = await getCategoriesCached(true);
  const exists = categories.some((c) => c.toLowerCase() === clean.toLowerCase());
  if (exists) {
    return { categories, added: false };
  }
  const next = await saveCategoriesList([...categories, clean]);
  return { categories: next, added: true };
}

export async function renameCategoryEverywhere(
  oldName: string,
  newName: string
): Promise<{ categories: string[]; updatedThumbnails: number }> {
  const from = oldName.trim();
  const to = newName.trim().slice(0, 60);
  if (!from || !to || to.toLowerCase() === 'all') {
    const { categories } = await getCategoriesCached();
    return { categories, updatedThumbnails: 0 };
  }

  const { categories } = await getCategoriesCached(true);
  const fromLower = from.toLowerCase();
  const nextCats = sanitizeCategories(
    categories.map((c) => (c.toLowerCase() === fromLower ? to : c))
  );
  if (!nextCats.some((c) => c.toLowerCase() === to.toLowerCase())) {
    nextCats.push(to);
  }
  const savedCats = await saveCategoriesList(nextCats);

  const allItems = await getAllGalleryItems(true);
  const changedItems = [];
  for (const item of allItems) {
    const nicheMatch = (item.niche || '').trim().toLowerCase() === fromLower;
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const tagMatch = tags.some((t) => t.trim().toLowerCase() === fromLower);
    if (!nicheMatch && !tagMatch) continue;

    const updatedTags = Array.from(
      new Set(tags.map((t) => (t.trim().toLowerCase() === fromLower ? to : t)))
    );
    changedItems.push({
      ...item,
      niche: nicheMatch ? to : item.niche,
      tags: updatedTags,
      updatedAt: new Date().toISOString(),
    });
  }

  if (changedItems.length > 0) {
    await saveGalleryItems(changedItems);
  }
  invalidateGalleryCache();

  return { categories: savedCats, updatedThumbnails: changedItems.length };
}

export async function removeCategorySafely(
  categoryName: string,
  options?: { deleteOrphanedThumbnails?: boolean }
): Promise<{ categories: string[]; removedThumbnails: number; strippedThumbnails: number }> {
  const name = categoryName.trim();
  const nameLower = name.toLowerCase();
  const allItems = await getAllGalleryItems(true);
  const matches = (t?: string) => (t || '').trim().toLowerCase() === nameLower;

  const toDelete = [];
  const toUpdate = [];

  for (const item of allItems) {
    const nicheMatches = matches(item.niche);
    const tags = Array.isArray(item.tags) ? item.tags : [];
    const tagMatches = tags.some(matches);
    if (!nicheMatches && !tagMatches) continue;

    const remainingTags = tags.filter((t) => !matches(t));
    const hasOtherNiche = Boolean(item.niche && !matches(item.niche));

    if (remainingTags.length === 0 && !hasOtherNiche && options?.deleteOrphanedThumbnails) {
      toDelete.push(item);
    } else {
      const nextNiche = matches(item.niche)
        ? remainingTags[0] || (hasOtherNiche ? item.niche : 'Uncategorized')
        : item.niche;
      toUpdate.push({
        ...item,
        niche: nextNiche,
        tags: remainingTags,
        updatedAt: new Date().toISOString(),
      });
    }
  }

  let removed = 0;
  for (const item of toDelete) {
    const res = await deleteGalleryItem(item.id, item.imageUrl);
    if (res.success) removed++;
  }

  let stripped = 0;
  if (toUpdate.length > 0) {
    await saveGalleryItems(toUpdate);
    stripped = toUpdate.length;
  }

  const { categories } = await getCategoriesCached(true);
  const updatedCats = await saveCategoriesList(categories.filter((c) => !matches(c)));
  invalidateGalleryCache();

  return {
    categories: updatedCats,
    removedThumbnails: removed,
    strippedThumbnails: stripped,
  };
}
