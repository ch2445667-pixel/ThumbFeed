export type NicheCategory = 
  | 'IRL'
  | 'Business'
  | 'Tech'
  | 'Entertainment'
  | 'Gaming'
  | 'Sports'
  | 'Documentary'
  | 'Educational'
  | (string & {});

export type VisualStyle = 
  | 'Face Close-up'
  | '3D Render / CGI'
  | 'Illustrated / Anime'
  | 'Minimalist & Clean'
  | 'Split Screen / Before-After'
  | 'Text-Heavy / Typography'
  | 'No-Text / Visual Hook'
  | 'High-Contrast Glow';

export type MediaKind = 'thumbnail' | 'poster';

export interface ThumbnailItem {
  id: string;
  // Absent means 'thumbnail'. Only posters carry kind: 'poster'.
  kind?: MediaKind;
  title: string;
  creator?: string;
  imageUrl: string;
  sourceUrl?: string;
  niche: NicheCategory;
  styles: VisualStyle[];
  tags: string[];
  colors?: string[];
  /**
   * Grid-sized variant (400px WebP) served in the wall. The full original in
   * imageUrl loads only when a tile is opened. Absent until the backfill and
   * for rows uploaded before it -- the card falls back to imageUrl.
   */
  thumbSmallUrl?: string;
  /**
   * Intrinsic pixel size, recorded at upload time so a card can reserve its
   * exact box before the image loads. Without this, masonry re-balances as
   * images arrive and tiles visibly jump.
   */
  width?: number;
  height?: number;
  ocrText?: string;
  /**
   * Hidden admin-entered visual description / custom search keywords.
   * Indexed for search across the gallery & boards, never rendered on cards or public views.
   */
  searchKeywords?: string;
  emotion?: 'Shocked' | 'Intense' | 'Curious' | 'Happy' | 'Mysterious' | 'Urgent' | 'Confident';
  breakdownNotes?: string;
  viewsEstimate?: string;
  subscribersCount?: string;
  publishedTime?: string;
  ytMetaSource?: 'youtube-api-v3' | 'scrape';
  ytMetaUpdatedAt?: string;
  source: 'pinterest' | 'youtube' | 'upload' | 'curated' | 'r2-storage';
  createdAt: string;
  updatedAt?: string;
  likesCount?: number;
  isFavorite?: boolean;
  trashedAt?: string;
  trashedBy?: string;
  imageHash?: string;
}

export interface CollectionBoard {
  id: string;
  name: string;
  description?: string;
  thumbnailIds: string[];
  createdAt: string;
  colorTheme?: string;
}

export interface FilterState {
  searchQuery: string;
  selectedNiche: NicheCategory | 'All';
  selectedStyles: VisualStyle[];
  /** Colour families, multi-select with OR matching. */
  selectedColors: string[];
  selectedEmotion?: string | null;
  sortBy: 'latest' | 'popular' | 'random';
}

