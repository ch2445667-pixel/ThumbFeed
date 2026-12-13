/**
 * Formats view counts into compact abbreviated form using K, M, or B suffixes
 * (e.g. 2488161 -> "2.5M", 16400 -> "16.4K", 950 -> "950") and never full words
 * like "million" or expanded comma-separated integers.
 */
export function formatShortViews(raw?: string | number | null): string {
  if (raw === null || raw === undefined) return '';

  const str = typeof raw === 'number' ? String(raw) : String(raw);
  const stripped = str
    .replace(/\bviews?\b/gi, '')
    .replace(/,/g, '')
    .trim();

  if (!stripped) return '';

  const match = stripped.match(
    /^(\d+(?:\.\d+)?)\s*(b|billion|m|million|k|thousand)?$/i
  );
  if (!match) {
    return '';
  }

  const base = parseFloat(match[1]);
  if (!Number.isFinite(base) || base < 0) return '';

  const unit = (match[2] || '').toLowerCase();
  let multiplier = 1;
  if (unit === 'b' || unit === 'billion') multiplier = 1e9;
  else if (unit === 'm' || unit === 'million') multiplier = 1e6;
  else if (unit === 'k' || unit === 'thousand') multiplier = 1e3;

  const total = base * multiplier;

  const formatScaled = (val: number, suffix: 'K' | 'M' | 'B'): string => {
    const rounded = Math.round(val * 10) / 10;
    return `${rounded.toString().replace(/\.0$/, '')}${suffix}`;
  };

  if (total >= 1e9) return formatScaled(total / 1e9, 'B');
  if (total >= 1e6) return formatScaled(total / 1e6, 'M');
  if (total >= 1e3) return formatScaled(total / 1e3, 'K');
  return String(Math.round(total));
}

const SHORT_UTC_MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/**
 * Returns true if the input represents an ISO timestamp or explicit calendar date
 * (rather than an already-relative label such as "6mo ago" or "Streamed 3 days ago").
 */
export function isIsoOrCalendarDate(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/\bago\b|\bjust now\b/i.test(trimmed)) return false;
  if (/^\d{4}-\d{2}-\d{2}(?:[T\s].*)?$/.test(trimmed)) {
    return !Number.isNaN(Date.parse(trimmed));
  }
  if (/^[A-Za-z]{3,9}\s+\d{1,2},\s+\d{4}$/.test(trimmed)) {
    return !Number.isNaN(Date.parse(trimmed));
  }
  return false;
}

/**
 * Deterministic SSR-safe UTC calendar date formatting (e.g. "Sep 16, 2024").
 */
export function formatPublishedExactDate(raw?: string | null): string {
  if (!isIsoOrCalendarDate(raw)) return '';
  const ts = Date.parse(raw!.trim());
  if (!Number.isFinite(ts)) return '';
  const d = new Date(ts);
  return `${SHORT_UTC_MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

export function formatTimeAgo(dateStr?: string | null, nowMs = Date.now()): string {
  if (!dateStr || typeof dateStr !== 'string') return '';
  try {
    const d = Date.parse(dateStr.trim());
    if (!Number.isFinite(d)) return '';
    const diff = (nowMs - d) / 1000;
    if (diff < 60) return 'just now';
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    if (diff < 604800) return `${Math.floor(diff / 86400)}d ago`;
    if (diff < 2592000) return `${Math.floor(diff / 604800)}w ago`;
    if (diff < 31536000) return `${Math.floor(diff / 2592000)}mo ago`;
    return `${Math.floor(diff / 31536000)}y ago`;
  } catch {
    return '';
  }
}

export function formatPublishedDisplay(
  publishedTime?: string | null,
  fallbackCreatedAt?: string | null,
  options?: { isClient?: boolean; includeExact?: boolean }
): { text: string; tooltip: string } {
  const isClient = options?.isClient ?? true;
  const includeExact = options?.includeExact ?? false;
  const cleanPub = (publishedTime || '').trim();

  if (cleanPub) {
    if (isIsoOrCalendarDate(cleanPub)) {
      const exact = formatPublishedExactDate(cleanPub);
      const ago = isClient ? formatTimeAgo(cleanPub) : '';
      if (includeExact) {
        return {
          text: exact && ago ? `${exact} (${ago})` : exact || ago,
          tooltip: exact ? `Uploaded ${exact}` : cleanPub,
        };
      }
      return {
        text: isClient ? (ago || exact) : exact,
        tooltip: exact ? `Uploaded ${exact}` : cleanPub,
      };
    }
    return { text: cleanPub, tooltip: cleanPub };
  }

  const fallback = (fallbackCreatedAt || '').trim();
  if (!fallback) return { text: '', tooltip: '' };
  const exact = formatPublishedExactDate(fallback);
  return {
    text: isClient ? formatTimeAgo(fallback) : exact,
    tooltip: exact || '',
  };
}
