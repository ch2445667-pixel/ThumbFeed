import crypto from 'node:crypto';
import { NicheCategory } from './types';
import { formatShortViews } from './formatViews';
import { isSafePinterestUrl, isSafeYouTubeDataApiUrl, isSafeYouTubeUrl } from './urlSafety';
import { safeExternalFetch, readResponseTextWithLimit } from './ssrfFetch';
import { getYouTubeApiKey, recordYouTubeApiQuotaUnits } from './youtubeConfig';

export interface YouTubeVideoDetail {
  videoId: string;
  title?: string;
  creator?: string;
  views?: string;
  subscribers?: string;
  publishedTime?: string;
  publishedAt?: string;
  thumbnailUrl?: string;
  source?: 'youtube-api-v3' | 'scrape';
}

export interface ExtractedChannelVideo {
  id: string;
  videoId: string;
  title: string;
  creator: string;
  imageUrl: string;
  sourceUrl: string;
  niche: NicheCategory;
  tags: string[];
  views?: string;
  publishedTime?: string;
}

export interface ExtractedPin {
  id: string;
  url: string;
  title: string;
  creator: string;
  imageUrl: string;
  fallbackImageUrls?: string[];
  niche: string;
  tags: string[];
}

function formatViews(count: number): string {
  if (isNaN(count) || count < 0) return '';
  return formatShortViews(count) || String(Math.round(count));
}

function parseIsoDurationSeconds(iso?: string): number {
  if (!iso || typeof iso !== 'string') return 0;
  const match = iso.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/i);
  if (!match) return 0;
  const days = Number(match[1] || 0);
  const hours = Number(match[2] || 0);
  const mins = Number(match[3] || 0);
  const secs = Number(match[4] || 0);
  return days * 86400 + hours * 3600 + mins * 60 + secs;
}

function pickBestApiThumbnail(thumbnails: any, videoId: string): string {
  const candidates = [
    thumbnails?.maxres?.url,
    thumbnails?.standard?.url,
    thumbnails?.high?.url,
    thumbnails?.medium?.url,
  ];
  for (const url of candidates) {
    if (typeof url === 'string' && isSafeYouTubeUrl(url)) {
      return url;
    }
  }
  return `https://i.ytimg.com/vi/${videoId}/maxresdefault.jpg`;
}

export function extractYouTubeVideoId(input: string): string | null {
  const trimmed = (input || '').trim();
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) return trimmed;
  const match = trimmed.match(
    /(?:watch\?(?:.*&)?v=|youtu\.be\/|\/shorts\/|\/embed\/|\/live\/)([a-zA-Z0-9_-]{11})/i
  );
  return match?.[1] || null;
}

async function fetchYouTubeVideosApiV3Chunk(
  videoIds: string[],
  apiKey: string
): Promise<{
  details: Record<string, YouTubeVideoDetail & { durationSeconds?: number; isExplicitShort?: boolean }>;
  ok: boolean;
}> {
  const cleanIds = videoIds.filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)).slice(0, 50);
  const details: Record<string, YouTubeVideoDetail & { durationSeconds?: number; isExplicitShort?: boolean }> = {};
  if (cleanIds.length === 0 || !apiKey) {
    return { details, ok: false };
  }

  try {
    const apiUrl = `https://www.googleapis.com/youtube/v3/videos?part=snippet,statistics,contentDetails&id=${encodeURIComponent(cleanIds.join(','))}`;
    const res = await safeExternalFetch(apiUrl, {
      allowedUrlCheck: isSafeYouTubeDataApiUrl,
      timeoutMs: 10000,
      headers: {
        'X-Goog-Api-Key': apiKey,
        Accept: 'application/json',
      },
    });
    recordYouTubeApiQuotaUnits(1);
    if (!res.ok) {
      return { details, ok: false };
    }

    const text = await readResponseTextWithLimit(res, 2 * 1024 * 1024);
    const data = JSON.parse(text);
    const items = Array.isArray(data?.items) ? data.items : [];

    for (const item of items) {
      const vid = typeof item?.id === 'string' ? item.id.trim() : '';
      if (!vid || !/^[a-zA-Z0-9_-]{11}$/.test(vid)) continue;

      const snippet = item.snippet || {};
      const stats = item.statistics || {};
      const contentDetails = item.contentDetails || {};

      const title = typeof snippet.title === 'string' ? snippet.title.trim() : undefined;
      let creator = typeof snippet.channelTitle === 'string' ? snippet.channelTitle.trim() : undefined;
      if (creator && creator === 'YouTube Creator') {
        creator = 'Unknown';
      }

      const publishedAt =
        typeof snippet.publishedAt === 'string' && snippet.publishedAt.trim()
          ? snippet.publishedAt.trim()
          : undefined;

      const rawViewCount = stats.viewCount !== undefined ? Number(stats.viewCount) : NaN;
      const views = Number.isFinite(rawViewCount) && rawViewCount >= 0
        ? formatViews(rawViewCount)
        : undefined;

      const durationSeconds = parseIsoDurationSeconds(contentDetails.duration);
      const lowerTitle = (title || '').toLowerCase();
      const lowerDesc = typeof snippet.description === 'string' ? snippet.description.toLowerCase() : '';
      const isExplicitShort =
        lowerTitle.includes('#shorts') ||
        lowerTitle.includes('#short') ||
        lowerTitle.includes('#reels') ||
        lowerDesc.includes('#shorts');

      details[vid] = {
        videoId: vid,
        title,
        creator: creator || 'Unknown',
        views,
        publishedTime: publishedAt,
        publishedAt,
        thumbnailUrl: pickBestApiThumbnail(snippet.thumbnails, vid),
        source: 'youtube-api-v3',
        durationSeconds,
        isExplicitShort,
      };
    }

    return { details, ok: true };
  } catch {
    return { details, ok: false };
  }
}

export async function fetchYouTubeVideoDetailsBatch(
  videoIds: string[]
): Promise<Record<string, YouTubeVideoDetail>> {
  const cleanIds = Array.from(
    new Set(videoIds.map((id) => id.trim()).filter((id) => /^[a-zA-Z0-9_-]{11}$/.test(id)))
  ).slice(0, 50);

  const results: Record<string, YouTubeVideoDetail> = {};
  if (cleanIds.length === 0) return results;

  // 1. Prefer authoritative YouTube Data API v3 when configured
  let remainingIds = [...cleanIds];
  try {
    const { apiKey } = await getYouTubeApiKey();
    if (apiKey) {
      const apiRes = await fetchYouTubeVideosApiV3Chunk(cleanIds, apiKey);
      if (apiRes.ok) {
        const missed: string[] = [];
        for (const vid of cleanIds) {
          const hit = apiRes.details[vid];
          if (hit) {
            results[vid] = {
              videoId: hit.videoId,
              title: hit.title,
              creator: hit.creator,
              views: hit.views,
              publishedTime: hit.publishedTime,
              publishedAt: hit.publishedAt,
              thumbnailUrl: hit.thumbnailUrl,
              source: 'youtube-api-v3',
            };
          } else {
            missed.push(vid);
          }
        }
        remainingIds = missed;
      }
    }
  } catch {}

  if (remainingIds.length === 0) {
    return results;
  }

  // 2. Fallback to oEmbed + public watch page when API key is not configured or item missed
  await Promise.all(
    remainingIds.map(async (cleanId) => {
      let title: string | undefined;
      let creator: string | undefined;
      let views: string | undefined;
      let subscribers: string | undefined;
      let publishedTime: string | undefined;
      let publishedAt: string | undefined;

      try {
        const oembedUrl = `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(cleanId)}&format=json`;
        const oembedRes = await safeExternalFetch(oembedUrl, {
          allowedUrlCheck: isSafeYouTubeUrl,
          timeoutMs: 8000,
          headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ThumbFeed/1.0)' },
        });
        if (oembedRes.ok) {
          const text = await readResponseTextWithLimit(oembedRes, 256 * 1024);
          const data = JSON.parse(text);
          if (data.title && data.title !== 'YouTube') title = data.title;
          if (data.author_name) creator = data.author_name;
        }
      } catch {}

      try {
        const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(cleanId)}`;
        const pageRes = await safeExternalFetch(watchUrl, {
          allowedUrlCheck: isSafeYouTubeUrl,
          timeoutMs: 8000,
          headers: {
            'User-Agent':
              'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Accept-Language': 'en-US,en;q=0.9',
          },
        });
        if (pageRes.ok) {
          const html = await readResponseTextWithLimit(pageRes, 3 * 1024 * 1024);
          const metaCountMatch = html.match(/itemprop=["']interactionCount["']\s+content=["'](\d+)["']/i);
          const jsonCountMatch = html.match(/"viewCount":\s*["'](\d+)["']/i);
          const simpleTextMatch = html.match(/"views":\s*\{\s*"simpleText":\s*["']([^"']+)["']/i);

          if (metaCountMatch?.[1]) views = formatViews(parseInt(metaCountMatch[1], 10));
          else if (jsonCountMatch?.[1]) views = formatViews(parseInt(jsonCountMatch[1], 10));
          else if (simpleTextMatch?.[1]) views = formatShortViews(simpleTextMatch[1]) || simpleTextMatch[1];

          const subsMatch =
            html.match(/"subscriberCountText":\s*\{\s*"simpleText":\s*["']([^"']+)["']/i) ||
            html.match(/"subscriberCountText":\s*\{\s*"accessibility":\s*\{\s*"accessibilityData":\s*\{\s*"label":\s*["']([^"']+)["']/i);
          if (subsMatch?.[1]) {
            subscribers = subsMatch[1].replace(/subscribers?/i, 'subs').trim();
          }

          const uploadDateMeta =
            html.match(/itemprop=["']uploadDate["']\s+content=["']([^"']+)["']/i) ||
            html.match(/itemprop=["']datePublished["']\s+content=["']([^"']+)["']/i);
          if (uploadDateMeta?.[1]) {
            publishedAt = uploadDateMeta[1].trim();
            publishedTime = publishedAt;
          } else {
            const dateMatch =
              html.match(/"dateText":\s*\{\s*"simpleText":\s*["']([^"']+)["']/i) ||
              html.match(/"relativeDateText":\s*\{\s*"simpleText":\s*["']([^"']+)["']/i);
            if (dateMatch?.[1]) {
              publishedTime = dateMatch[1];
            }
          }

          if (!creator) {
            const authorMatch =
              html.match(/<link itemprop=["']name["']\s+content=["']([^"']+)["']/i) ||
              html.match(/"ownerChannelName":\s*["']([^"']+)["']/i);
            if (authorMatch?.[1]) creator = authorMatch[1];
          }
          if (!title) {
            const titleMatch = html.match(/<meta property=["']og:title["']\s+content=["']([^"']+)["']/i);
            if (titleMatch?.[1]) title = titleMatch[1];
          }
        }
      } catch {}

      if (creator && (creator.toLowerCase().includes('tanzee') || creator.trim() === 'YouTube Creator')) {
        creator = 'Unknown';
      }

      if (title || creator || views || publishedTime) {
        results[cleanId] = {
          videoId: cleanId,
          title,
          creator: creator || 'Unknown',
          views,
          subscribers,
          publishedTime,
          publishedAt,
          thumbnailUrl: `https://i.ytimg.com/vi/${cleanId}/maxresdefault.jpg`,
          source: 'scrape',
        };
      }
    })
  );

  return results;
}

async function resolveChannelViaApiV3(
  cleanInput: string,
  targetUrl: string,
  apiKey: string
): Promise<{
  channelId: string;
  channelTitle: string;
  channelAvatar: string;
  uploadsPlaylistId: string;
} | null> {
  const fetchChannelQuery = async (queryParam: string) => {
    const url = `https://www.googleapis.com/youtube/v3/channels?part=snippet,contentDetails&${queryParam}`;
    const res = await safeExternalFetch(url, {
      allowedUrlCheck: isSafeYouTubeDataApiUrl,
      timeoutMs: 8000,
      headers: {
        'X-Goog-Api-Key': apiKey,
        Accept: 'application/json',
      },
    });
    recordYouTubeApiQuotaUnits(1);
    if (!res.ok) return null;
    const data = JSON.parse(await readResponseTextWithLimit(res, 512 * 1024));
    const ch = Array.isArray(data?.items) ? data.items[0] : null;
    if (!ch?.contentDetails?.relatedPlaylists?.uploads) return null;
    return {
      channelId: String(ch.id || ''),
      channelTitle: String(ch.snippet?.title || cleanInput),
      channelAvatar: String(
        ch.snippet?.thumbnails?.medium?.url || ch.snippet?.thumbnails?.default?.url || ''
      ),
      uploadsPlaylistId: String(ch.contentDetails.relatedPlaylists.uploads),
    };
  };

  try {
    const channelIdMatch = targetUrl.match(/\/channel\/(UC[a-zA-Z0-9_-]{22})/i);
    if (channelIdMatch?.[1]) {
      return await fetchChannelQuery(`id=${encodeURIComponent(channelIdMatch[1])}`);
    }

    const handleMatch = targetUrl.match(/youtube\.com\/(@[a-zA-Z0-9_.-]+)/i);
    if (handleMatch?.[1]) {
      const hit = await fetchChannelQuery(`forHandle=${encodeURIComponent(handleMatch[1])}`);
      if (hit) return hit;
    }

    if (cleanInput.startsWith('@')) {
      const hit = await fetchChannelQuery(`forHandle=${encodeURIComponent(cleanInput)}`);
      if (hit) return hit;
    }

    const userMatch = targetUrl.match(/youtube\.com\/(?:user|c)\/([a-zA-Z0-9_.-]+)/i);
    if (userMatch?.[1]) {
      const hit = await fetchChannelQuery(`forUsername=${encodeURIComponent(userMatch[1])}`);
      if (hit) return hit;
    }
  } catch {}
  return null;
}

async function extractChannelViaApiV3(
  cleanInput: string,
  targetUrl: string,
  requestedLimit: number,
  apiKey: string
): Promise<{
  channel: { name: string; avatar: string; url: string };
  videos: ExtractedChannelVideo[];
} | null> {
  const ch = await resolveChannelViaApiV3(cleanInput, targetUrl, apiKey);
  if (!ch) return null;

  // Fetch up to 2.5x requestedLimit candidate IDs so we still fulfill requestedLimit after filtering Shorts
  const candidateLimit = Math.min(Math.max(requestedLimit * 2, 50), 150);
  const candidateIds: string[] = [];
  const seenIds = new Set<string>();
  let nextPageToken = '';

  for (let page = 0; page < 4 && candidateIds.length < candidateLimit; page++) {
    const pageParam = nextPageToken ? `&pageToken=${encodeURIComponent(nextPageToken)}` : '';
    const plUrl = `https://www.googleapis.com/youtube/v3/playlistItems?part=contentDetails&playlistId=${encodeURIComponent(ch.uploadsPlaylistId)}&maxResults=50${pageParam}`;
    const res = await safeExternalFetch(plUrl, {
      allowedUrlCheck: isSafeYouTubeDataApiUrl,
      timeoutMs: 9000,
      headers: {
        'X-Goog-Api-Key': apiKey,
        Accept: 'application/json',
      },
    });
    recordYouTubeApiQuotaUnits(1);
    if (!res.ok) break;

    const data = JSON.parse(await readResponseTextWithLimit(res, 1024 * 1024));
    const items = Array.isArray(data?.items) ? data.items : [];
    for (const item of items) {
      const vid = item?.contentDetails?.videoId;
      if (typeof vid === 'string' && /^[a-zA-Z0-9_-]{11}$/.test(vid) && !seenIds.has(vid)) {
        seenIds.add(vid);
        candidateIds.push(vid);
      }
    }
    nextPageToken = typeof data?.nextPageToken === 'string' ? data.nextPageToken : '';
    if (!nextPageToken) break;
  }

  if (candidateIds.length === 0) return null;

  const longForm: ExtractedChannelVideo[] = [];
  const fallbackShortOrUnknown: ExtractedChannelVideo[] = [];

  for (let i = 0; i < candidateIds.length; i += 50) {
    const chunk = candidateIds.slice(i, i + 50);
    const { details, ok } = await fetchYouTubeVideosApiV3Chunk(chunk, apiKey);
    if (!ok) continue;

    for (const vid of chunk) {
      const d = details[vid];
      if (!d) continue;
      const titleText = d.title || 'YouTube Video';
      const creatorName = d.creator && d.creator !== 'Unknown' ? d.creator : ch.channelTitle;
      const { niche, tags } = classifyNicheFromTitle(titleText, creatorName);
      const entry: ExtractedChannelVideo = {
        id: `ch-yt-${vid}`,
        videoId: vid,
        title: titleText,
        creator: creatorName || 'YouTube Creator',
        imageUrl: `https://i.ytimg.com/vi/${vid}/maxresdefault.jpg`,
        sourceUrl: `https://www.youtube.com/watch?v=${vid}`,
        niche,
        tags,
        views: d.views || '',
        publishedTime: d.publishedTime || '',
      };

      const isShortClip = Boolean(d.isExplicitShort) || (d.durationSeconds !== undefined && d.durationSeconds > 0 && d.durationSeconds <= 61);
      if (isShortClip) {
        if (!d.isExplicitShort) fallbackShortOrUnknown.push(entry);
      } else {
        longForm.push(entry);
      }
    }

    if (longForm.length >= requestedLimit) break;
  }

  const finalList = (longForm.length > 0 ? longForm : fallbackShortOrUnknown).slice(0, requestedLimit);
  if (finalList.length === 0) return null;

  return {
    channel: {
      name: ch.channelTitle || cleanInput,
      avatar: ch.channelAvatar,
      url: targetUrl,
    },
    videos: finalList,
  };
}

function classifyNicheFromTitle(title: string, channelName = ''): { niche: NicheCategory; tags: string[] } {
  const lower = `${title} ${channelName}`.toLowerCase();
  let niche: NicheCategory = 'Tech';
  let tags: string[] = ['YouTube Thumbnail', 'High CTR', 'Creator'];

  if (
    lower.includes('documentary') || lower.includes('geopolitical') || lower.includes('history') ||
    lower.includes('mystery') || lower.includes('truth') || lower.includes('investigation') ||
    lower.includes('dark reality') || lower.includes('secret') || lower.includes('scam') ||
    lower.includes('downfall') || lower.includes('conspiracy')
  ) {
    niche = 'Documentary';
    tags = ['Documentary', 'Deep Dive', 'True Story', 'Investigation', 'Curiosity'];
  } else if (
    lower.includes('vlog') || lower.includes('lifestyle') || lower.includes('daily') ||
    lower.includes('routine') || lower.includes('day in') || lower.includes('living in') ||
    lower.includes('fashion') || lower.includes('travel') || lower.includes('room tour') ||
    lower.includes('irl')
  ) {
    niche = 'IRL';
    tags = ['IRL', 'Lifestyle', 'Daily Vlog', 'Personal Experience', 'Authentic'];
  } else if (
    lower.includes('gym') || lower.includes('fitness') || lower.includes('workout') ||
    lower.includes('muscle') || lower.includes('bodybuilding') || lower.includes('physique') ||
    lower.includes('football') || lower.includes('soccer') || lower.includes('racing') ||
    lower.includes('f1') || lower.includes('sports') || lower.includes('athlete') ||
    lower.includes('transformation')
  ) {
    niche = 'Sports';
    tags = ['Sports', 'Workout', 'Bodybuilding', 'Athletics', 'Transformation'];
  } else if (
    lower.includes('game') || lower.includes('gaming') || lower.includes('minecraft') ||
    lower.includes('roblox') || lower.includes('gta') || lower.includes('stream') ||
    lower.includes('fortnite') || lower.includes('valorant') || lower.includes('pokemon') ||
    lower.includes('playstation') || lower.includes('xbox') || lower.includes('twitch')
  ) {
    niche = 'Gaming';
    tags = ['Gaming', 'Gameplay', 'High Stakes', 'YouTube Gaming', 'Victory Royale'];
  } else if (
    lower.includes('money') || lower.includes('million') || lower.includes('business') ||
    lower.includes('invest') || lower.includes('finance') || lower.includes('sales') ||
    lower.includes('rich') || lower.includes('dollar') || lower.includes('crypto') ||
    lower.includes('stock') || lower.includes('real estate') || lower.includes('startup') ||
    lower.includes('economy') || lower.includes('wealth')
  ) {
    niche = 'Business';
    tags = ['Business', 'Entrepreneur', 'Finance Growth', 'Investing', 'Passive Income'];
  } else if (
    lower.includes('tutorial') || lower.includes('course') || lower.includes('photoshop') ||
    lower.includes('after effects') || lower.includes('guide') || lower.includes('learn') ||
    lower.includes('how to') || lower.includes('editing') || lower.includes('masterclass') ||
    lower.includes('design') || lower.includes('lesson')
  ) {
    niche = 'Educational';
    tags = ['Educational', 'Tutorial', 'Masterclass', 'Step-by-Step', 'Pro Tips'];
  } else if (
    lower.includes('mrbeast') || lower.includes('challenge') || lower.includes('viral') ||
    lower.includes('prank') || lower.includes('comedy') || lower.includes('survive') ||
    lower.includes('trapped') || lower.includes('last to') || lower.includes('$1') ||
    lower.includes('extreme') || lower.includes('100 days')
  ) {
    niche = 'Entertainment';
    tags = ['Entertainment', 'Viral Challenge', 'MrBeast Style', 'High Energy', 'Click Magnet'];
  } else if (
    lower.includes('ai') || lower.includes('tech') || lower.includes('apple') ||
    lower.includes('iphone') || lower.includes('macbook') || lower.includes('coding') ||
    lower.includes('hardware') || lower.includes('gadgets') || lower.includes('software') ||
    lower.includes('mkbhd')
  ) {
    niche = 'Tech';
    tags = ['Tech', 'AI Tools', 'Hardware', 'Software', 'Gadgets'];
  }

  return { niche, tags };
}

function isShorts(node: any): boolean {
  if (!node) return true;
  if (node.contentType && (node.contentType.includes('SHORT') || node.contentType.includes('REEL'))) {
    return true;
  }
  const navUrl =
    node.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url ||
    node.rendererContext?.commandContext?.onTap?.innertubeCommand?.commandMetadata?.webCommandMetadata?.url ||
    '';
  if (navUrl.includes('/shorts/')) return true;
  if (Array.isArray(node.thumbnailOverlays)) {
    for (const overlay of node.thumbnailOverlays) {
      const timeRenderer = overlay.thumbnailOverlayTimeStatusRenderer;
      if (timeRenderer) {
        if (timeRenderer.style === 'SHORTS') return true;
        const text = timeRenderer.text?.accessibility?.accessibilityData?.label || '';
        if (text.toLowerCase().includes('short') || text.toLowerCase().includes('reel')) return true;
      }
    }
  }
  const title = (
    node.title?.runs?.[0]?.text ||
    node.title?.simpleText ||
    node.metadata?.lockupMetadataViewModel?.title?.content ||
    ''
  ).toLowerCase();
  if (title.includes('#shorts') || title.includes('#short') || title.includes('#reels')) return true;
  if (node.reelItemRenderer || node.shortsLockupViewModel) return true;
  return false;
}

function findContinuationToken(obj: any): string | null {
  if (!obj || typeof obj !== 'object') return null;
  if (obj.continuationItemRenderer?.continuationEndpoint?.continuationCommand?.token) {
    return obj.continuationItemRenderer.continuationEndpoint.continuationCommand.token;
  }
  if (obj.continuationEndpoint?.continuationCommand?.token) {
    return obj.continuationEndpoint.continuationCommand.token;
  }
  if (obj.continuationCommand?.token) return obj.continuationCommand.token;

  if (Array.isArray(obj)) {
    for (const item of obj) {
      const token = findContinuationToken(item);
      if (token) return token;
    }
  } else {
    for (const key of Object.keys(obj)) {
      if (key === 'trackingParams' || key === 'accessibility') continue;
      const token = findContinuationToken(obj[key]);
      if (token) return token;
    }
  }
  return null;
}

function extractAllVideos(
  obj: any,
  channelFallbackName: string,
  seenIds: Set<string>,
  list: ExtractedChannelVideo[] = []
): ExtractedChannelVideo[] {
  if (!obj || typeof obj !== 'object') return list;

  if (obj.lockupViewModel) {
    const l = obj.lockupViewModel;
    if (!isShorts(l)) {
      const vId = l.contentId || l.rendererContext?.commandContext?.onTap?.innertubeCommand?.watchEndpoint?.videoId;
      if (vId && vId.length === 11 && !seenIds.has(vId)) {
        seenIds.add(vId);
        const titleText = l.metadata?.lockupMetadataViewModel?.title?.content || 'YouTube Video';
        let viewsText = '';
        let publishedText = '';
        const metadataRows = l.metadata?.lockupMetadataViewModel?.metadata?.contentMetadataViewModel?.metadataRows;
        if (Array.isArray(metadataRows)) {
          for (const row of metadataRows) {
            if (Array.isArray(row.metadataParts)) {
              for (const part of row.metadataParts) {
                const txt = (part.text?.content || '').trim();
                const a11y = (part.accessibilityLabel || '').trim();
                if (a11y.toLowerCase().includes('view') || txt.toLowerCase().includes('view')) {
                  viewsText = formatShortViews(a11y || txt) || a11y || txt;
                } else if (
                  a11y.toLowerCase().includes('ago') ||
                  txt.toLowerCase().includes('ago') ||
                  txt.toLowerCase().includes('stream') ||
                  a11y.toLowerCase().includes('stream')
                ) {
                  publishedText = txt || a11y;
                } else if (!viewsText && /^\d+[\d\.,]*[KMB]?$/i.test(txt)) {
                  viewsText = formatShortViews(txt) || txt;
                }
              }
            }
          }
        }
        const { niche, tags } = classifyNicheFromTitle(titleText, channelFallbackName);
        list.push({
          id: `ch-yt-${vId}`,
          videoId: vId,
          title: titleText,
          creator: channelFallbackName || 'YouTube Creator',
          imageUrl: `https://i.ytimg.com/vi/${vId}/maxresdefault.jpg`,
          sourceUrl: `https://www.youtube.com/watch?v=${vId}`,
          niche,
          tags,
          views: viewsText,
          publishedTime: publishedText,
        });
      }
    }
    return list;
  }

  const renderer = obj.videoRenderer || obj.gridVideoRenderer || obj.compactVideoRenderer;
  if (renderer) {
    if (!isShorts(renderer)) {
      const vId = renderer.videoId;
      if (vId && vId.length === 11 && !seenIds.has(vId)) {
        seenIds.add(vId);
        const titleText = renderer.title?.runs?.[0]?.text || renderer.title?.simpleText || 'YouTube Video';
        const ownerName =
          renderer.ownerText?.runs?.[0]?.text ||
          renderer.shortBylineText?.runs?.[0]?.text ||
          channelFallbackName;
        const rawViewText =
          renderer.viewCountText?.simpleText ||
          renderer.viewCountText?.runs?.map((r: any) => r.text).join('') ||
          '';
        const viewText = formatShortViews(rawViewText) || rawViewText;
        const published = renderer.publishedTimeText?.simpleText || '';
        const { niche, tags } = classifyNicheFromTitle(titleText, ownerName);
        list.push({
          id: `ch-yt-${vId}`,
          videoId: vId,
          title: titleText,
          creator: ownerName || 'YouTube Creator',
          imageUrl: `https://i.ytimg.com/vi/${vId}/maxresdefault.jpg`,
          sourceUrl: `https://www.youtube.com/watch?v=${vId}`,
          niche,
          tags,
          views: viewText,
          publishedTime: published,
        });
      }
    }
    return list;
  }

  if (Array.isArray(obj)) {
    for (const item of obj) extractAllVideos(item, channelFallbackName, seenIds, list);
  } else {
    for (const key of Object.keys(obj)) {
      if (key === 'trackingParams' || key === 'accessibility') continue;
      extractAllVideos(obj[key], channelFallbackName, seenIds, list);
    }
  }
  return list;
}

export async function extractYouTubeChannelOrVideo(
  input: string,
  requestedLimitRaw = 30
): Promise<
  | {
      success: true;
      channel: { name: string; avatar: string; url: string };
      count: number;
      requestedLimit: number;
      videos: ExtractedChannelVideo[];
      items: ExtractedChannelVideo[];
    }
  | { success: false; error: string; status: number }
> {
  const requestedLimit = Math.min(Math.max(Number.isFinite(requestedLimitRaw) ? requestedLimitRaw : 30, 1), 100);
  const cleanInput = input.trim();

  const singleVideoId = extractYouTubeVideoId(cleanInput);
  if (singleVideoId) {
    const batchDetails = await fetchYouTubeVideoDetailsBatch([singleVideoId]).catch(
      () => ({} as Record<string, YouTubeVideoDetail>)
    );
    const det = batchDetails[singleVideoId];

    let videoTitle = det?.title || 'YouTube Video';
    let authorName = det?.creator && det.creator !== 'Unknown' ? det.creator : 'YouTube Creator';
    let thumbUrl = det?.thumbnailUrl || `https://i.ytimg.com/vi/${singleVideoId}/maxresdefault.jpg`;

    if (videoTitle === 'YouTube Video' || authorName === 'YouTube Creator') {
      try {
        const oembedRes = await safeExternalFetch(
          `https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=${encodeURIComponent(singleVideoId)}&format=json`,
          { allowedUrlCheck: isSafeYouTubeUrl, timeoutMs: 8000 }
        );
        if (oembedRes.ok) {
          const odata = JSON.parse(await readResponseTextWithLimit(oembedRes, 256 * 1024));
          if (odata.title && videoTitle === 'YouTube Video') videoTitle = odata.title;
          if (odata.author_name && authorName === 'YouTube Creator') authorName = odata.author_name;
          if (odata.thumbnail_url && isSafeYouTubeUrl(odata.thumbnail_url)) thumbUrl = odata.thumbnail_url;
        }
      } catch {}
    }

    const { niche, tags } = classifyNicheFromTitle(videoTitle, authorName);
    const singleItem: ExtractedChannelVideo = {
      id: `ch-yt-${singleVideoId}`,
      videoId: singleVideoId,
      title: videoTitle,
      creator: authorName,
      imageUrl: thumbUrl,
      sourceUrl: `https://www.youtube.com/watch?v=${singleVideoId}`,
      niche,
      tags,
      views: det?.views || '',
      publishedTime: det?.publishedTime || '',
    };

    return {
      success: true,
      channel: {
        name: authorName,
        avatar: `https://i.ytimg.com/vi/${singleVideoId}/hqdefault.jpg`,
        url: `https://www.youtube.com/watch?v=${singleVideoId}`,
      },
      count: 1,
      requestedLimit,
      videos: [singleItem],
      items: [singleItem],
    };
  }

  let targetUrl = cleanInput;
  if (cleanInput.startsWith('@')) {
    targetUrl = `https://www.youtube.com/${cleanInput}/videos`;
  } else if (!cleanInput.startsWith('http')) {
    targetUrl = cleanInput.includes('youtube.com/')
      ? `https://${cleanInput}`
      : `https://www.youtube.com/@${cleanInput.replace(/^@/, '')}/videos`;
  }

  if (targetUrl.includes('youtube.com/')) {
    targetUrl = targetUrl
      .replace(/\/shorts\/?$/, '/videos')
      .replace(/\/featured\/?$/, '/videos')
      .replace(/\/streams\/?$/, '/videos');
    if (!targetUrl.endsWith('/videos')) {
      targetUrl = targetUrl.replace(/\/+$/, '') + '/videos';
    }
  }

  if (!isSafeYouTubeUrl(targetUrl)) {
    return {
      success: false,
      error: 'Only valid YouTube channel URLs or handles are supported.',
      status: 400,
    };
  }

  // Prefer official YouTube Data API v3 when API key is configured
  let apiKey = '';
  try {
    apiKey = (await getYouTubeApiKey()).apiKey;
    if (apiKey) {
      const apiChannel = await extractChannelViaApiV3(cleanInput, targetUrl, requestedLimit, apiKey);
      if (apiChannel && apiChannel.videos.length > 0) {
        return {
          success: true,
          channel: apiChannel.channel,
          count: apiChannel.videos.length,
          requestedLimit,
          videos: apiChannel.videos,
          items: apiChannel.videos,
        };
      }
    }
  } catch {}

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36',
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'Accept-Language': 'en-US,en;q=0.9',
  };

  let html = '';
  try {
    const res = await safeExternalFetch(targetUrl, {
      headers,
      allowedUrlCheck: isSafeYouTubeUrl,
      timeoutMs: 10000,
    });
    if (res.ok && (!res.url || isSafeYouTubeUrl(res.url))) {
      html = await readResponseTextWithLimit(res, 5 * 1024 * 1024);
    }
  } catch {}

  let extractedVideos: ExtractedChannelVideo[] = [];
  const seenVideoIds = new Set<string>();
  let channelTitle = '';
  let channelAvatar = '';
  let channelId = '';
  let innertubeApiKey = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8';
  let clientVersion = '2.20260820.08.00';
  let continuationToken: string | null = null;

  if (html) {
    const titleMatch = html.match(/<meta property="og:title" content="([^"]+)">/) || html.match(/<title>([^<]+)<\/title>/);
    if (titleMatch?.[1]) channelTitle = titleMatch[1].replace(' - YouTube', '').trim();

    const avatarMatch = html.match(/<meta property="og:image" content="([^"]+)">/);
    if (avatarMatch?.[1]) channelAvatar = avatarMatch[1];

    const channelIdMatch = html.match(/channel_id=([a-zA-Z0-9_-]{24})/) || html.match(/browse_id=([a-zA-Z0-9_-]{24})/);
    if (channelIdMatch?.[1]) channelId = channelIdMatch[1];

    // If API key is set and URL was a custom /c/ handle that needed HTML channelId resolution, try API v3 now
    if (apiKey && channelId) {
      const apiById = await extractChannelViaApiV3(
        cleanInput,
        `https://www.youtube.com/channel/${channelId}`,
        requestedLimit,
        apiKey
      ).catch(() => null);
      if (apiById && apiById.videos.length > 0) {
        return {
          success: true,
          channel: apiById.channel,
          count: apiById.videos.length,
          requestedLimit,
          videos: apiById.videos,
          items: apiById.videos,
        };
      }
    }

    const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([a-zA-Z0-9_-]{20,80})"/);
    if (apiKeyMatch?.[1]) innertubeApiKey = apiKeyMatch[1];

    const clientVerMatch = html.match(/"INNERTUBE_CONTEXT_CLIENT_VERSION":"([^"]+)"/) || html.match(/"cver":"([^"]+)"/);
    if (clientVerMatch?.[1]) clientVersion = clientVerMatch[1];

    const ytDataMatch =
      html.match(/var ytInitialData\s*=\s*(\{[\s\S]+?\});<\/script>/) ||
      html.match(/ytInitialData\s*=\s*(\{[\s\S]+?\});/);
    if (ytDataMatch?.[1]) {
      try {
        const ytData = JSON.parse(ytDataMatch[1]);
        extractAllVideos(ytData, channelTitle || cleanInput, seenVideoIds, extractedVideos);
        continuationToken = findContinuationToken(ytData);
      } catch {}
    }

    let paginationAttempts = 0;
    const maxPages = Math.ceil(requestedLimit / 25) + 3;
    while (
      extractedVideos.length < requestedLimit &&
      continuationToken &&
      innertubeApiKey &&
      paginationAttempts < maxPages
    ) {
      paginationAttempts++;
      try {
        const browseUrl = `https://www.youtube.com/youtubei/v1/browse?key=${encodeURIComponent(innertubeApiKey)}`;
        const browseRes = await safeExternalFetch(browseUrl, {
          method: 'POST',
          allowedUrlCheck: isSafeYouTubeUrl,
          timeoutMs: 10000,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': headers['User-Agent'],
            'Accept-Language': headers['Accept-Language'],
          },
          body: JSON.stringify({
            context: { client: { clientName: 'WEB', clientVersion, hl: 'en', gl: 'US' } },
            continuation: continuationToken,
          }),
        });
        if (!browseRes.ok) break;
        const browseData = JSON.parse(await readResponseTextWithLimit(browseRes, 3 * 1024 * 1024));
        extractAllVideos(browseData, channelTitle || cleanInput, seenVideoIds, extractedVideos);
        continuationToken = findContinuationToken(browseData);
      } catch {
        break;
      }
    }
  }

  if (extractedVideos.length === 0 && channelId && /^[a-zA-Z0-9_-]{24}$/.test(channelId)) {
    try {
      const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(channelId)}`;
      const rssRes = await safeExternalFetch(rssUrl, { allowedUrlCheck: isSafeYouTubeUrl, timeoutMs: 8000 });
      if (rssRes.ok) {
        const xml = await readResponseTextWithLimit(rssRes, 2 * 1024 * 1024);
        const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
        let entryMatch;
        while ((entryMatch = entryRegex.exec(xml)) !== null && extractedVideos.length < requestedLimit) {
          const entryStr = entryMatch[1];
          const vId = entryStr.match(/<yt:videoId>(.*?)<\/yt:videoId>/)?.[1];
          const title = entryStr.match(/<title>(.*?)<\/title>/)?.[1] || 'YouTube Video';
          const author = entryStr.match(/<name>(.*?)<\/name>/)?.[1] || channelTitle || cleanInput;
          const pub = entryStr.match(/<published>(.*?)<\/published>/)?.[1];
          if (vId && !seenVideoIds.has(vId) && !title.toLowerCase().includes('#short')) {
            seenVideoIds.add(vId);
            const { niche, tags } = classifyNicheFromTitle(title, author);
            extractedVideos.push({
              id: `ch-yt-${vId}`,
              videoId: vId,
              title,
              creator: author,
              imageUrl: `https://i.ytimg.com/vi/${vId}/maxresdefault.jpg`,
              sourceUrl: `https://www.youtube.com/watch?v=${vId}`,
              niche,
              tags,
              publishedTime: pub || '',
            });
          }
        }
      }
    } catch {}
  }

  const uniqueVideos: ExtractedChannelVideo[] = [];
  const finalSeen = new Set<string>();
  for (const v of extractedVideos) {
    const vId = v.videoId?.trim();
    if (!vId || finalSeen.has(vId)) continue;
    finalSeen.add(vId);
    uniqueVideos.push(v);
  }
  extractedVideos = uniqueVideos.slice(0, requestedLimit);

  // If API key is configured and scraped videos lack API v3 views/dates, enrich in batches of 50
  if (apiKey && extractedVideos.length > 0) {
    for (let i = 0; i < extractedVideos.length; i += 50) {
      const slice = extractedVideos.slice(i, i + 50);
      const needsEnrich = slice.filter((v) => !v.views || !v.publishedTime);
      if (needsEnrich.length === 0) continue;
      const { details, ok } = await fetchYouTubeVideosApiV3Chunk(
        needsEnrich.map((v) => v.videoId),
        apiKey
      );
      if (!ok) continue;
      for (const v of slice) {
        const d = details[v.videoId];
        if (d) {
          if (d.views) v.views = d.views;
          if (d.publishedTime) v.publishedTime = d.publishedTime;
          if (d.title) v.title = d.title;
          if (d.creator && d.creator !== 'Unknown') v.creator = d.creator;
        }
      }
    }
  }

  if (extractedVideos.length === 0) {
    return {
      success: false,
      error: 'No long-form videos could be found for this channel. Please check the URL or handle (e.g. @MrBeast or youtube.com/@MrBeast).',
      status: 404,
    };
  }

  return {
    success: true,
    channel: { name: channelTitle || cleanInput, avatar: channelAvatar, url: targetUrl },
    count: extractedVideos.length,
    requestedLimit,
    videos: extractedVideos,
    items: extractedVideos,
  };
}

function cleanPinterestUrl(raw: string): string {
  const trimmed = (raw || '').replace(/[,;.\)\]"'!?]+$/, '').trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  return `https://${trimmed}`;
}

function decodeHtmlEntities(input: string): string {
  return (input || '')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&#x0*27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&nbsp;/gi, ' ')
    .trim();
}

export function classifyPinterestNiche(title: string): { niche: string; tags: string[] } {
  const lower = (title || '').toLowerCase();
  if (lower.includes('design') || lower.includes('thumbnail') || lower.includes('graphic') || lower.includes('ui') || lower.includes('art')) {
    return { niche: 'Tech', tags: ['Design', 'Graphics', 'Creative'] };
  }
  if (lower.includes('outfit') || lower.includes('fashion') || lower.includes('aesthetic') || lower.includes('vlog') || lower.includes('lifestyle')) {
    return { niche: 'IRL', tags: ['Aesthetic', 'Fashion', 'Lifestyle'] };
  }
  if (lower.includes('gym') || lower.includes('workout') || lower.includes('fitness') || lower.includes('sport')) {
    return { niche: 'Sports', tags: ['Fitness', 'Workout', 'Sports'] };
  }
  if (lower.includes('money') || lower.includes('business') || lower.includes('finance')) {
    return { niche: 'Business', tags: ['Business', 'Finance', 'Growth'] };
  }
  if (lower.includes('game') || lower.includes('gaming') || lower.includes('anime')) {
    return { niche: 'Gaming', tags: ['Gaming', 'Anime', 'Concept Art'] };
  }
  return { niche: 'Entertainment', tags: ['Pinterest', 'Inspiration', 'Visual Art'] };
}

function parseMetaTagMap(html: string): Record<string, string> {
  const map: Record<string, string> = {};
  const metaRegex = /<meta\b([^>]*?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = metaRegex.exec(html)) !== null) {
    const attrs = match[1];
    const propMatch =
      attrs.match(/\bproperty\s*=\s*["']([^"']+)["']/i) ||
      attrs.match(/\bname\s*=\s*["']([^"']+)["']/i);
    const contentMatch = attrs.match(/\bcontent\s*=\s*["']([^"']*)["']/i);
    if (propMatch?.[1] && contentMatch?.[1]) {
      const key = propMatch[1].trim().toLowerCase();
      if (!map[key]) {
        map[key] = decodeHtmlEntities(contentMatch[1]);
      }
    }
  }
  return map;
}

function isValidPinContentImageUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || !isSafePinterestUrl(trimmed)) return false;
  if (trimmed.includes('d5/3b/01')) return false;
  if (/\/\d+x\d+_RS\//i.test(trimmed)) return false;
  if (/\/custom_covers\//i.test(trimmed)) return false;
  if (/\.(mp4|m3u8|webm|mov)(?:$|\?)/i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.toLowerCase();
    if (!host.endsWith('.pinimg.com')) return false;
  } catch {
    return false;
  }
  return true;
}

function dedupeImageCandidates(
  candidates: Array<string | undefined | null>,
  excludeUrl?: string
): string[] {
  const seen = new Set<string>();
  if (excludeUrl) seen.add(excludeUrl);
  const out: string[] = [];
  for (const candidate of candidates) {
    if (!isValidPinContentImageUrl(candidate)) continue;
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    out.push(candidate);
  }
  return out;
}

function extractPinPreloadImage(html: string): string | undefined {
  const linkRegex = /<link\b([^>]*?)>/gi;
  let match: RegExpExecArray | null;
  while ((match = linkRegex.exec(html)) !== null) {
    const attrs = match[1];
    const isPreload =
      /\bid\s*=\s*["']pin-image-preload["']/i.test(attrs) ||
      (/\brel\s*=\s*["']preload["']/i.test(attrs) && /\bas\s*=\s*["']image["']/i.test(attrs));
    if (!isPreload) continue;
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (hrefMatch?.[1] && isValidPinContentImageUrl(hrefMatch[1])) {
      return hrefMatch[1];
    }
  }
  return undefined;
}

function parseScriptJsonById(html: string, scriptId: string): any | null {
  const escapedId = scriptId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(
    `<script[^>]*\\bid\\s*=\\s*["']${escapedId}["'][^>]*>([\\s\\S]*?)<\\/script>`,
    'i'
  );
  const m = html.match(re);
  if (!m?.[1]) return null;
  try {
    return JSON.parse(m[1]);
  } catch {
    return null;
  }
}

/**
 * Extracts JSON payloads passed into Pinterest's Relay hydration calls:
 * window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__(queryKey, jsonPayload)
 */
function extractRelayCompletedPayloads(html: string): any[] {
  const payloads: any[] = [];
  const marker = '__PWS_RELAY_REGISTER_COMPLETED_REQUEST__';
  let searchFrom = 0;

  while (payloads.length < 40) {
    const markerIdx = html.indexOf(marker, searchFrom);
    if (markerIdx === -1) break;

    const callOpenIdx = html.indexOf('(', markerIdx + marker.length);
    if (callOpenIdx === -1) break;

    // Locate the first top-level JSON object argument (after query key string)
    let objStart = -1;
    let inQuote: '"' | "'" | null = null;
    let escaped = false;
    const scanLimit = Math.min(html.length, callOpenIdx + 1200);
    for (let i = callOpenIdx + 1; i < scanLimit; i++) {
      const ch = html[i];
      if (escaped) {
        escaped = false;
        continue;
      }
      if (inQuote) {
        if (ch === '\\') {
          escaped = true;
        } else if (ch === inQuote) {
          inQuote = null;
        }
        continue;
      }
      if (ch === '"' || ch === "'") {
        inQuote = ch;
        continue;
      }
      if (ch === '{') {
        objStart = i;
        break;
      }
      if (ch === ')' || ch === ';') {
        break;
      }
    }

    if (objStart === -1) {
      searchFrom = callOpenIdx + 1;
      continue;
    }

    let depth = 0;
    let inStr = false;
    let strEscaped = false;
    let objEnd = -1;
    for (let i = objStart; i < html.length; i++) {
      const ch = html[i];
      if (strEscaped) {
        strEscaped = false;
        continue;
      }
      if (inStr) {
        if (ch === '\\') {
          strEscaped = true;
        } else if (ch === '"') {
          inStr = false;
        }
        continue;
      }
      if (ch === '"') {
        inStr = true;
        continue;
      }
      if (ch === '{') {
        depth++;
      } else if (ch === '}') {
        depth--;
        if (depth === 0) {
          objEnd = i;
          break;
        }
      }
    }

    if (objEnd === -1) break;

    try {
      const parsed = JSON.parse(html.slice(objStart, objEnd + 1));
      if (parsed && typeof parsed === 'object') {
        payloads.push(parsed);
      }
    } catch {
      // Ignore malformed Relay chunk
    }

    searchFrom = objEnd + 1;
  }

  return payloads;
}

const PINIMG_CONTENT_URL_REGEX =
  /https:\/\/i\.pinimg\.com\/((?:videos\/thumbnails\/)?(?:originals|1200x|736x|720p|564x|474x|480p|236x))\/([0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-f]{2}\/[0-9a-zA-Z._-]+)\.(jpg|jpeg|png|webp|gif)/gi;

const PINIMG_SIZE_RANK: Record<string, number> = {
  originals: 8,
  '1200x': 7,
  '736x': 6,
  'videos/thumbnails/originals': 6,
  'videos/thumbnails/720p': 5,
  '564x': 4,
  '474x': 3,
  'videos/thumbnails/480p': 3,
  '236x': 2,
  'videos/thumbnails/236x': 1,
};

function extractRankedPinimgImages(html: string): Array<{ url: string; hashKey: string; rank: number }> {
  const byHash = new Map<string, { url: string; hashKey: string; rank: number }>();
  let m: RegExpExecArray | null;
  const re = new RegExp(PINIMG_CONTENT_URL_REGEX.source, 'gi');
  while ((m = re.exec(html)) !== null) {
    const size = m[1].toLowerCase();
    const pathHash = m[2].toLowerCase();
    const ext = m[3].toLowerCase();
    const url = `https://i.pinimg.com/${size}/${pathHash}.${ext}`;
    if (!isValidPinContentImageUrl(url)) continue;
    const rank = PINIMG_SIZE_RANK[size] || 0;
    const prev = byHash.get(pathHash);
    if (!prev || rank > prev.rank) {
      byHash.set(pathHash, { url, hashKey: pathHash, rank });
    }
  }
  return Array.from(byHash.values()).sort((a, b) => b.rank - a.rank);
}

function cleanPinterestTitle(raw?: string): string {
  if (!raw) return '';
  const cleaned = decodeHtmlEntities(raw)
    .replace(/\s*\|\s*Pinterest.*$/i, '')
    .replace(/\s*-\s*Pinterest.*$/i, '')
    .replace(/^Pinterest\s*[-|:]?\s*/i, '')
    .trim();
  if (!cleaned || cleaned.toLowerCase() === 'pinterest' || cleaned.toLowerCase() === 'discover ideas') {
    return '';
  }
  return cleaned.slice(0, 180);
}

interface RelayPinExtraction {
  entityId?: string;
  seoUrl?: string;
  title?: string;
  creator?: string;
  images: string[];
}

function collectPinNodeImageCandidates(pinNode: any): string[] {
  if (!pinNode || typeof pinNode !== 'object') return [];
  const raw: Array<string | undefined> = [
    pinNode.imageSpec_orig?.url,
    pinNode.images_orig?.url,
    pinNode.imageSpec_1200x?.url,
    pinNode.images_1200x?.url,
    pinNode.imageSpec_736x?.url,
    pinNode.images_736x?.url,
    pinNode.images?.orig?.url,
    pinNode.images?.originals?.url,
    pinNode.images?.['1200x']?.url,
    pinNode.images?.['736x']?.url,
    pinNode.imageSpec_564x?.url,
    pinNode.images_564x?.url,
    pinNode.images?.['564x']?.url,
    pinNode.imageSpec_474x?.url,
    pinNode.images_474x?.url,
    pinNode.images?.['474x']?.url,
    pinNode.imageSpec_236x?.url,
    pinNode.images_236x?.url,
    pinNode.images?.['236x']?.url,
  ];

  // Video pin thumbnails
  const videoLists = [pinNode.videos?.videoList, pinNode.video?.videoList];
  for (const videoList of videoLists) {
    if (videoList && typeof videoList === 'object') {
      for (const variant of Object.values(videoList) as any[]) {
        if (typeof variant?.thumbnail === 'string') {
          raw.push(variant.thumbnail);
        }
      }
    }
  }

  // StoryPin / IdeaPin pages
  const storyPages = pinNode.storyPinData?.pages;
  if (Array.isArray(storyPages)) {
    for (const page of storyPages.slice(0, 6)) {
      const pageImgs = page?.image?.images;
      if (pageImgs && typeof pageImgs === 'object') {
        raw.push(
          pageImgs.originals?.url,
          pageImgs['1200x']?.url,
          pageImgs['736x']?.url,
          pageImgs['474x']?.url,
          pageImgs['236x']?.url
        );
      }
      if (Array.isArray(page?.blocks)) {
        for (const block of page.blocks.slice(0, 4)) {
          const bImgs = block?.image?.images;
          if (bImgs && typeof bImgs === 'object') {
            raw.push(bImgs.originals?.url, bImgs['736x']?.url, bImgs['474x']?.url);
          }
          const bVideoList = block?.video?.videoList;
          if (bVideoList && typeof bVideoList === 'object') {
            for (const variant of Object.values(bVideoList) as any[]) {
              if (typeof variant?.thumbnail === 'string') {
                raw.push(variant.thumbnail);
              }
            }
          }
        }
      }
    }
  }

  // Only accept imageLargeUrl if it's a valid non-_RS pin content image
  raw.push(pinNode.imageLargeUrl);

  return dedupeImageCandidates(raw);
}

function extractRelayPinNodes(payloads: any[]): RelayPinExtraction[] {
  const results: RelayPinExtraction[] = [];
  const seenKeys = new Set<string>();
  const visitedObjects = new Set<any>();

  const walk = (node: any, depth: number) => {
    if (!node || typeof node !== 'object' || depth > 14 || visitedObjects.has(node) || results.length >= 60) {
      return;
    }
    visitedObjects.add(node);

    if (Array.isArray(node)) {
      for (const item of node) {
        walk(item, depth + 1);
      }
      return;
    }

    const typename = node.__typename;
    const isLikelyPin =
      typename === 'Pin' ||
      ((typeof node.entityId === 'string' || typeof node.id === 'string') &&
        (node.imageSpec_orig ||
          node.imageSpec_736x ||
          node.images_orig ||
          node.images ||
          node.storyPinData ||
          node.videos) &&
        !node.pinCount &&
        !node.owner);

    if (isLikelyPin) {
      const images = collectPinNodeImageCandidates(node);
      if (images.length > 0) {
        const entityId =
          typeof node.entityId === 'string'
            ? node.entityId
            : typeof node.id === 'string' && /^\d{6,25}$/.test(node.id)
              ? node.id
              : undefined;
        const seoUrl =
          typeof node.seoUrl === 'string' && node.seoUrl.startsWith('/pin/')
            ? node.seoUrl
            : undefined;
        const dedupeKey = entityId || images[0];
        if (!seenKeys.has(dedupeKey)) {
          seenKeys.add(dedupeKey);
          const creatorObj = node.nativeCreator || node.pinner || node.originPinner || {};
          const rawCreator =
            creatorObj.fullName ||
            creatorObj.full_name ||
            creatorObj.username ||
            node.domain ||
            '';
          const rawTitle =
            node.title ||
            node.gridTitle ||
            node.grid_title ||
            node.closeupUnifiedDescription ||
            node.description ||
            '';
          results.push({
            entityId,
            seoUrl,
            title: cleanPinterestTitle(typeof rawTitle === 'string' ? rawTitle : '') || undefined,
            creator: typeof rawCreator === 'string' && rawCreator.trim() ? rawCreator.trim() : undefined,
            images,
          });
        }
      }
      // Do not descend into nested creator/board/relatedPins inside a Pin object when extracting pins
      return;
    }

    for (const [key, val] of Object.entries(node)) {
      if (
        key === 'nativeCreator' ||
        key === 'pinner' ||
        key === 'originPinner' ||
        key === 'owner' ||
        key === 'viewer'
      ) {
        continue;
      }
      if (val && typeof val === 'object') {
        walk(val, depth + 1);
      }
    }
  };

  for (const payload of payloads) {
    walk(payload, 0);
  }

  return results;
}

function extractInlineSsrPin(html: string): {
  title?: string;
  imageUrl?: string;
  fallbackImageUrls?: string[];
  seoUrl?: string;
  creator?: string;
} | null {
  const idx = html.indexOf('"__typename":"Pin"');
  if (idx === -1) return null;
  const slice = html.slice(Math.max(0, idx - 2500), Math.min(html.length, idx + 2500));

  const specOrig = slice.match(/"imageSpec_orig"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  const spec1200 = slice.match(/"imageSpec_1200x"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  const spec736 = slice.match(/"imageSpec_736x"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  const spec564 = slice.match(/"imageSpec_564x"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  const spec474 = slice.match(/"imageSpec_474x"\s*:\s*\{[^}]*"url"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/)?.[1];
  const videoThumb = slice.match(/"thumbnail"\s*:\s*"(https:\/\/i\.pinimg\.com\/videos\/thumbnails\/[^"]+)"/)?.[1];
  const largeMatches = Array.from(
    slice.matchAll(/"imageLargeUrl"\s*:\s*"(https:\/\/i\.pinimg\.com\/[^"]+)"/g)
  ).map((m) => m[1]);

  const candidates = dedupeImageCandidates([
    specOrig,
    spec1200,
    spec736,
    videoThumb,
    spec564,
    spec474,
    ...largeMatches,
  ]);

  const titleMatch = slice.match(/"title"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);
  const seoMatch = slice.match(/"seoUrl"\s*:\s*"(\/pin\/[^"]+)"/);
  const creatorMatch =
    slice.match(/"fullName"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/) ||
    slice.match(/"username"\s*:\s*"([^"\\]*(?:\\.[^"\\]*)*)"/);

  let parsedTitle = '';
  if (titleMatch?.[1]) {
    try {
      parsedTitle = JSON.parse(`"${titleMatch[1]}"`);
    } catch {
      parsedTitle = titleMatch[1];
    }
  }
  let parsedCreator = '';
  if (creatorMatch?.[1]) {
    try {
      parsedCreator = JSON.parse(`"${creatorMatch[1]}"`);
    } catch {
      parsedCreator = creatorMatch[1];
    }
  }

  if (candidates.length === 0 && !parsedTitle) return null;
  return {
    title: cleanPinterestTitle(parsedTitle) || undefined,
    imageUrl: candidates[0],
    fallbackImageUrls: candidates.slice(1),
    seoUrl: seoMatch?.[1],
    creator: parsedCreator || undefined,
  };
}

function collectReduxPinImages(imagesObj: any): string[] {
  if (!imagesObj || typeof imagesObj !== 'object') return [];
  const order = ['orig', 'originals', '1200x', '736x', '564x', '474x', '236x'];
  return dedupeImageCandidates(order.map((key) => imagesObj[key]?.url));
}

function safeIdSuffix(raw: string): string {
  const cleaned = (raw || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (cleaned && cleaned.length <= 64) return cleaned;
  return crypto.createHash('sha1').update(raw || crypto.randomUUID()).digest('hex').slice(0, 14);
}

/**
 * Pure parser for Pinterest pin or board HTML (exported for unit tests).
 */
export function parsePinterestPageHtml(
  html: string,
  pageUrl: string,
  oembed?: { title?: string; author_name?: string; thumbnail_url?: string } | null
): ExtractedPin[] {
  const isPinRoute = /\/pin\/[^/]+/i.test(pageUrl);
  const meta = parseMetaTagMap(html);
  const initialProps = parseScriptJsonById(html, '__PWS_INITIAL_PROPS__');
  const pwsData = parseScriptJsonById(html, '__PWS_DATA__');
  const reduxState = initialProps?.initialReduxState || pwsData?.props?.initialReduxState || null;
  const relayPayloads = extractRelayCompletedPayloads(html);
  const relayPins = relayPayloads.length > 0 ? extractRelayPinNodes(relayPayloads) : [];

  // Board / Profile extraction when page is NOT a single pin and Redux state has pins
  if (!isPinRoute && reduxState?.pins && typeof reduxState.pins === 'object') {
    const boardObj = Object.values(reduxState.boards || {})[0] as any;
    const boardName = cleanPinterestTitle(boardObj?.name || meta['og:title'] || '');
    const boardOwner =
      (boardObj?.owner?.full_name || boardObj?.owner?.username || '').trim() || 'Pinterest Curator';

    const pinsByKey = reduxState.pins as Record<string, any>;
    const feedEntries = Object.values(reduxState.feeds || {}).flat() as Array<{ id?: string; type?: string }>;
    const orderedPinKeys =
      feedEntries.length > 0
        ? feedEntries.map((entry) => entry?.id).filter((id): id is string => Boolean(id && pinsByKey[id]))
        : Object.keys(pinsByKey);

    const seenImgs = new Set<string>();
    const extracted: ExtractedPin[] = [];

    for (const key of orderedPinKeys) {
      if (extracted.length >= 40) break;
      const pinObj = pinsByKey[key];
      const imgCandidates = collectReduxPinImages(pinObj?.images);
      const imageUrl = imgCandidates[0];
      if (!imageUrl || seenImgs.has(imageUrl)) continue;
      seenImgs.add(imageUrl);

      const rawPinId = String(pinObj?.id || key);
      const isNumericPinId = /^\d{6,25}$/.test(rawPinId);
      const pinTitle =
        cleanPinterestTitle(pinObj?.title || pinObj?.grid_title || pinObj?.description) ||
        (boardName ? `${boardName} #${extracted.length + 1}` : `Pinterest Pin #${extracted.length + 1}`);
      const pinCreator =
        (pinObj?.pinner?.full_name || pinObj?.pinner?.username || '').trim() || boardOwner;
      const { niche, tags } = classifyPinterestNiche(`${pinTitle} ${boardName}`);

      extracted.push({
        id: `pin-${safeIdSuffix(rawPinId)}`,
        url: isNumericPinId ? `https://www.pinterest.com/pin/${rawPinId}/` : pageUrl,
        title: pinTitle,
        creator: pinCreator,
        imageUrl,
        fallbackImageUrls: imgCandidates.slice(1),
        niche,
        tags,
      });
    }

    if (extracted.length > 0) {
      return extracted;
    }
  }

  // Board / Profile extraction via Relay payloads when Redux state is absent
  if (!isPinRoute && relayPins.length > 0) {
    const boardTitleMatch = html.match(/<title>([^<]*)<\/title>/i);
    const boardName = cleanPinterestTitle(meta['og:title'] || boardTitleMatch?.[1] || '');
    const seenImgs = new Set<string>();
    const extracted: ExtractedPin[] = [];

    for (const rp of relayPins) {
      if (extracted.length >= 40) break;
      const imageUrl = rp.images[0];
      if (!imageUrl || seenImgs.has(imageUrl)) continue;
      seenImgs.add(imageUrl);

      const title =
        rp.title ||
        (boardName ? `${boardName} #${extracted.length + 1}` : `Pinterest Pin #${extracted.length + 1}`);
      const { niche, tags } = classifyPinterestNiche(`${title} ${boardName}`);
      const pinUrl = rp.seoUrl
        ? `https://www.pinterest.com${rp.seoUrl}`
        : rp.entityId && /^\d{6,25}$/.test(rp.entityId)
          ? `https://www.pinterest.com/pin/${rp.entityId}/`
          : pageUrl;

      extracted.push({
        id: rp.entityId ? `pin-${safeIdSuffix(rp.entityId)}` : `pin-${safeIdSuffix(imageUrl)}`,
        url: pinUrl,
        title,
        creator: rp.creator || 'Pinterest Curator',
        imageUrl,
        fallbackImageUrls: rp.images.slice(1),
        niche,
        tags,
      });
    }

    if (extracted.length > 0) {
      return extracted;
    }
  }

  // Board fallback: if board page has multiple ranked pinimg content images in HTML
  if (!isPinRoute) {
    const ranked = extractRankedPinimgImages(html);
    if (ranked.length > 1) {
      const boardTitleMatch = html.match(/<title>([^<]*)<\/title>/i);
      const boardName = cleanPinterestTitle(meta['og:title'] || boardTitleMatch?.[1] || '');
      return ranked.slice(0, 40).map((entry, idx) => {
        const title = boardName ? `${boardName} #${idx + 1}` : `Pinterest Pin #${idx + 1}`;
        const { niche, tags } = classifyPinterestNiche(`${title} ${boardName}`);
        return {
          id: `pin-${safeIdSuffix(entry.hashKey)}`,
          url: pageUrl,
          title,
          creator: 'Pinterest Curator',
          imageUrl: entry.url,
          niche,
          tags,
        };
      });
    }
  }

  // Single Pin extraction
  const pinIdFromUrl = pageUrl.match(/\/pin\/(?:[^/]*--)?(\d+)/i)?.[1];
  const matchedRelayPin =
    (pinIdFromUrl
      ? relayPins.find(
          (rp) =>
            rp.entityId === pinIdFromUrl ||
            (rp.seoUrl && rp.seoUrl.includes(pinIdFromUrl))
        )
      : undefined) || relayPins[0];

  const ssrPin = extractInlineSsrPin(html);
  const reduxPinValues = reduxState?.pins ? (Object.values(reduxState.pins) as any[]) : [];
  const reduxPin = reduxPinValues[0];
  const preloadImg = extractPinPreloadImage(html);
  const rankedImgs = extractRankedPinimgImages(html);

  const metaImageCandidates = [meta['og:image'], meta['twitter:image:src'], meta['twitter:image']].filter(
    (u): u is string => isValidPinContentImageUrl(u)
  );

  const oembedImg =
    oembed?.thumbnail_url && isValidPinContentImageUrl(oembed.thumbnail_url)
      ? oembed.thumbnail_url.replace(/\/(236x|474x|170x)\//, '/736x/')
      : undefined;

  const allCandidates = dedupeImageCandidates([
    ...(matchedRelayPin?.images || []),
    ...collectReduxPinImages(reduxPin?.images),
    ssrPin?.imageUrl,
    ...(ssrPin?.fallbackImageUrls || []),
    preloadImg,
    ...metaImageCandidates,
    ...(matchedRelayPin || ssrPin || reduxPin || preloadImg || metaImageCandidates.length > 0
      ? []
      : rankedImgs.map((r) => r.url)),
    rankedImgs[0]?.url,
    oembedImg,
    oembed?.thumbnail_url,
  ]);

  const bestImage = allCandidates[0];
  if (!bestImage) return [];

  const titleTag = html.match(/<title>([^<]*)<\/title>/i)?.[1];
  const resolvedTitle =
    cleanPinterestTitle(matchedRelayPin?.title) ||
    cleanPinterestTitle(ssrPin?.title) ||
    cleanPinterestTitle(reduxPin?.title || reduxPin?.grid_title) ||
    cleanPinterestTitle(oembed?.title) ||
    cleanPinterestTitle(meta['og:title'] || meta['twitter:title']) ||
    cleanPinterestTitle(titleTag) ||
    'Pinterest Inspiration';

  let pinnerFromMeta = '';
  if (meta['pinterestapp:pinner']) {
    const pinnerMatch = meta['pinterestapp:pinner'].match(/pinterest\.[^/]+\/([^/?#]+)/i);
    if (pinnerMatch?.[1]) pinnerFromMeta = pinnerMatch[1];
  }
  const creator =
    (
      oembed?.author_name ||
      matchedRelayPin?.creator ||
      ssrPin?.creator ||
      reduxPin?.pinner?.full_name ||
      reduxPin?.pinner?.username ||
      pinnerFromMeta ||
      ''
    ).trim() || 'Pinterest Curator';

  const resolvedSeoUrl = matchedRelayPin?.seoUrl || ssrPin?.seoUrl;
  const pinIdMatch =
    pageUrl.match(/\/pin\/(?:[^/]*--)?(\d+)/i) ||
    (resolvedSeoUrl || '').match(/\/pin\/(?:[^/]*--)?(\d+)/i);
  const id = pinIdMatch?.[1]
    ? `pin-${pinIdMatch[1]}`
    : matchedRelayPin?.entityId
      ? `pin-${safeIdSuffix(matchedRelayPin.entityId)}`
      : `pin-${safeIdSuffix(bestImage)}`;

  const { niche, tags } = classifyPinterestNiche(resolvedTitle);
  return [
    {
      id,
      url: resolvedSeoUrl ? `https://www.pinterest.com${resolvedSeoUrl}` : pageUrl,
      title: resolvedTitle,
      creator,
      imageUrl: bestImage,
      fallbackImageUrls: allCandidates.slice(1, 8),
      niche,
      tags,
    },
  ];
}

async function fetchPinterestOEmbed(
  pinUrl: string
): Promise<{ title?: string; author_name?: string; thumbnail_url?: string } | null> {
  if (!/\/pin\//i.test(pinUrl)) return null;
  try {
    const oembedUrl = `https://www.pinterest.com/oembed.json?url=${encodeURIComponent(pinUrl)}`;
    const res = await safeExternalFetch(oembedUrl, {
      allowedUrlCheck: isSafePinterestUrl,
      timeoutMs: 6000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; ThumbFeed/1.0)',
        Accept: 'application/json',
      },
    });
    if (!res.ok) return null;
    const text = await readResponseTextWithLimit(res, 128 * 1024);
    const data = JSON.parse(text);
    if (!data || typeof data !== 'object') return null;
    return {
      title: typeof data.title === 'string' ? data.title : undefined,
      author_name: typeof data.author_name === 'string' ? data.author_name : undefined,
      thumbnail_url: typeof data.thumbnail_url === 'string' ? data.thumbnail_url : undefined,
    };
  } catch {
    return null;
  }
}

async function extractFromPinterestUrl(targetUrl: string): Promise<ExtractedPin[]> {
  if (!isSafePinterestUrl(targetUrl)) return [];

  // Handle direct *.pinimg.com CDN image URLs directly without reading image bytes as HTML
  try {
    const parsed = new URL(targetUrl);
    if (
      parsed.hostname.toLowerCase().endsWith('.pinimg.com') &&
      /\.(jpg|jpeg|png|webp|gif)(?:$|\?)/i.test(targetUrl)
    ) {
      const upgraded = targetUrl.replace(/\/(236x|170x|60x60)\//, '/736x/');
      const { niche, tags } = classifyPinterestNiche('Pinterest Image');
      const fallbackImageUrls = dedupeImageCandidates(
        [
          upgraded.replace(/\/(736x|474x|564x|236x)\//, '/1200x/'),
          upgraded.replace(/\/(736x|474x|564x|236x)\//, '/originals/'),
          targetUrl,
        ],
        upgraded
      );
      return [
        {
          id: `pin-${safeIdSuffix(upgraded)}`,
          url: upgraded,
          title: 'Pinterest Pin',
          creator: 'Pinterest Curator',
          imageUrl: upgraded,
          fallbackImageUrls,
          niche,
          tags,
        },
      ];
    }
  } catch {
    return [];
  }

  let html = '';
  let finalUrl = targetUrl;

  try {
    const res = await safeExternalFetch(targetUrl, {
      allowedUrlCheck: isSafePinterestUrl,
      maxRedirects: 5,
      timeoutMs: 12000,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (res.url && isSafePinterestUrl(res.url)) {
      finalUrl = res.url;
    }
    if (res.ok) {
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.startsWith('image/')) {
        const { niche, tags } = classifyPinterestNiche('Pinterest Image');
        return [
          {
            id: `pin-${safeIdSuffix(finalUrl)}`,
            url: finalUrl,
            title: 'Pinterest Pin',
            creator: 'Pinterest Curator',
            imageUrl: finalUrl,
            niche,
            tags,
          },
        ];
      }
      html = await readResponseTextWithLimit(res, 4 * 1024 * 1024);
    }
  } catch {
    // Continue to oEmbed fallback for single pin URLs
  }

  const oembed = await fetchPinterestOEmbed(finalUrl);
  if (html) {
    const parsed = parsePinterestPageHtml(html, finalUrl, oembed);
    if (parsed.length > 0) return parsed;
  }

  if (oembed?.thumbnail_url && isValidPinContentImageUrl(oembed.thumbnail_url)) {
    const upgradedImg = oembed.thumbnail_url.replace(/\/(236x|474x|170x)\//, '/736x/');
    const title = cleanPinterestTitle(oembed.title) || 'Pinterest Inspiration';
    const pinIdMatch = finalUrl.match(/\/pin\/(?:[^/]*--)?(\d+)/i);
    const { niche, tags } = classifyPinterestNiche(title);
    return [
      {
        id: pinIdMatch?.[1] ? `pin-${pinIdMatch[1]}` : `pin-${safeIdSuffix(finalUrl)}`,
        url: finalUrl,
        title,
        creator: (oembed.author_name || '').trim() || 'Pinterest Curator',
        imageUrl: upgradedImg,
        fallbackImageUrls: dedupeImageCandidates([oembed.thumbnail_url], upgradedImg),
        niche,
        tags,
      },
    ];
  }

  return [];
}

export async function extractPinterestPins(params: {
  url?: string;
  urls?: string[];
  text?: string;
}): Promise<{ items: ExtractedPin[]; error?: string }> {
  const candidates: string[] = [];
  if (params.text) {
    const urlRegex =
      /(?:https?:\/\/)?(?:(?:[a-zA-Z0-9-]+\.)?pinterest\.[a-z]{2,}(?:\.[a-z]{2,})?\/[^\s"'<>]+|pin\.it\/[^\s"'<>]+|i\.pinimg\.com\/[^\s"'<>]+)/gi;
    candidates.push(...(params.text.match(urlRegex) || []));
  }
  if (Array.isArray(params.urls)) candidates.push(...params.urls);
  if (params.url) candidates.push(params.url);

  const uniqueCleanUrls = Array.from(new Set(candidates.map(cleanPinterestUrl))).filter(
    (u) => u.length > 10 && isSafePinterestUrl(u)
  );
  if (uniqueCleanUrls.length === 0) {
    return {
      items: [],
      error: 'No valid Pinterest URLs found. Paste a pin link (pinterest.com/pin/... or pin.it/...) or public board URL.',
    };
  }

  const results: ExtractedPin[] = [];
  const seenImages = new Set<string>();
  const urlsToProcess = uniqueCleanUrls.slice(0, 30);

  // Extract in small concurrent batches for snappy multi-link imports
  const CONCURRENCY = 5;
  for (let i = 0; i < urlsToProcess.length; i += CONCURRENCY) {
    const batch = urlsToProcess.slice(i, i + CONCURRENCY);
    const extractedLists = await Promise.all(batch.map((u) => extractFromPinterestUrl(u)));
    for (const pins of extractedLists) {
      for (const pin of pins) {
        if (seenImages.has(pin.imageUrl)) continue;
        seenImages.add(pin.imageUrl);
        results.push(pin);
        if (results.length >= 60) break;
      }
      if (results.length >= 60) break;
    }
    if (results.length >= 60) break;
  }

  if (results.length === 0) {
    return {
      items: [],
      error:
        'Could not extract images from this Pinterest link. Make sure the pin or board is public and try the full pin URL.',
    };
  }

  return { items: results };
}
