import type { ThumbnailItem } from './types';

/**
 * Matches a thumbnail against a search query across visible metadata
 * and hidden admin-entered `searchKeywords` (visual descriptions / custom search notes).
 */
export function doesThumbnailMatchSearch(
  item: Pick<ThumbnailItem, 'title' | 'creator' | 'ocrText' | 'tags' | 'niche' | 'searchKeywords'>,
  rawQuery: string
): boolean {
  const needle = rawQuery.trim().toLowerCase();
  if (!needle) return true;

  const title = (item.title || '').toLowerCase();
  const creator = (item.creator || '').toLowerCase();
  const ocrText = (item.ocrText || '').toLowerCase();
  const niche = (item.niche || '').toLowerCase();
  const searchKeywords = (item.searchKeywords || '').toLowerCase();
  const tags = Array.isArray(item.tags)
    ? item.tags.map((t) => (t || '').toLowerCase()).filter(Boolean)
    : [];

  if (
    title.includes(needle) ||
    creator.includes(needle) ||
    ocrText.includes(needle) ||
    niche.includes(needle) ||
    searchKeywords.includes(needle) ||
    tags.some((t) => t.includes(needle))
  ) {
    return true;
  }

  // Allow multi-word natural queries (e.g. "red arrow shocked") to match
  // across the combined searchable fields even when words are separated.
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (tokens.length > 1) {
    const combined = [title, creator, ocrText, niche, searchKeywords, ...tags]
      .filter(Boolean)
      .join(' ');
    return tokens.every((token) => combined.includes(token));
  }

  return false;
}
