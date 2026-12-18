import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { doesThumbnailMatchSearch } from './searchMatch';
import type { ThumbnailItem } from './types';

function makeItem(overrides: Partial<ThumbnailItem> = {}): ThumbnailItem {
  return {
    id: 'thumb-1',
    title: 'How I Built a SaaS in 48 Hours',
    creator: 'Marc Lou',
    imageUrl: 'https://example.com/thumb.webp',
    niche: 'Business',
    styles: [],
    tags: ['SaaS', 'Indie Hacker'],
    colors: [],
    source: 'upload',
    createdAt: '2026-01-01T00:00:00.000Z',
    likesCount: 0,
    ...overrides,
  };
}

describe('doesThumbnailMatchSearch', () => {
  it('matches empty or whitespace query', () => {
    const item = makeItem();
    assert.equal(doesThumbnailMatchSearch(item, ''), true);
    assert.equal(doesThumbnailMatchSearch(item, '   '), true);
  });

  it('matches hidden searchKeywords by substring (case-insensitive)', () => {
    const item = makeItem({
      searchKeywords: 'man pointing at glowing laptop with neon red arrow and shocked expression',
    });
    assert.equal(doesThumbnailMatchSearch(item, 'glowing laptop'), true);
    assert.equal(doesThumbnailMatchSearch(item, 'NEON RED ARROW'), true);
    assert.equal(doesThumbnailMatchSearch(item, 'purple unicorn'), false);
  });

  it('matches multi-word queries across combined visible and hidden fields', () => {
    const item = makeItem({
      searchKeywords: 'dark background yellow cash stack pointing finger',
    });
    // Combines hidden keyword tokens ("yellow", "cash") + visible creator ("Marc")
    assert.equal(doesThumbnailMatchSearch(item, 'cash yellow marc'), true);
    // Combines title + tag + hidden description out of order
    assert.equal(doesThumbnailMatchSearch(item, 'pointing saas dark'), true);
    // Missing token returns false
    assert.equal(doesThumbnailMatchSearch(item, 'cash yellow helicopter'), false);
  });

  it('handles missing optional fields cleanly', () => {
    const item = makeItem({
      creator: undefined,
      ocrText: undefined,
      searchKeywords: undefined,
      tags: [],
    });
    assert.equal(doesThumbnailMatchSearch(item, '48 hours'), true);
    assert.equal(doesThumbnailMatchSearch(item, 'missing keyword'), false);
  });
});
