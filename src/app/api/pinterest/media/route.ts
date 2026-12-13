import { NextRequest, NextResponse } from 'next/server';
import {
  isAllowedPinimgMediaUrl,
  verifyPinterestMediaProxyParams,
} from '@/lib/pinterestStore';
import { assertResolvedPublicUrl } from '@/lib/ssrfFetch';

export const dynamic = 'force-dynamic';

const PINIMG_FETCH_HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
  Referer: 'https://www.pinterest.com/',
  Accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
};

function buildPinimgProxyCandidates(primaryUrl: string): string[] {
  const candidates: string[] = [];
  const push = (u: string) => {
    if (u && isAllowedPinimgMediaUrl(u) && !candidates.includes(u)) {
      candidates.push(u);
    }
  };

  // Pinterest CDN issues 301 from /600x/ -> /564x/; prefer /564x/ first to save a redirect RTT
  if (primaryUrl.includes('/600x/')) {
    push(primaryUrl.replace('/600x/', '/564x/'));
  }
  push(primaryUrl);

  const sizeDirs = ['/564x/', '/736x/', '/1200x/', '/originals/', '/474x/'];
  const matched = sizeDirs.find((dir) => primaryUrl.includes(dir)) ||
    (primaryUrl.includes('/600x/') ? '/600x/' : undefined);
  if (matched) {
    const hasNonJpg = /\.(png|webp)(?:$|\?)/i.test(primaryUrl);
    for (const dir of sizeDirs) {
      if (dir === matched) continue;
      const swapped = primaryUrl.replace(matched, dir);
      push(swapped);
      if (hasNonJpg && dir !== '/originals/') {
        push(swapped.replace(/\.(png|webp)(?=$|\?)/i, '.jpg'));
      }
    }
  }

  return candidates.slice(0, 6);
}

async function fetchPinimgWithSafeRedirects(startUrl: string): Promise<Response | null> {
  let currentUrl = startUrl;
  const maxRedirects = 4;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    if (!isAllowedPinimgMediaUrl(currentUrl)) return null;
    await assertResolvedPublicUrl(currentUrl, {
      allowedUrlCheck: isAllowedPinimgMediaUrl,
    });

    const upstream = await fetch(currentUrl, {
      method: 'GET',
      redirect: 'manual',
      headers: PINIMG_FETCH_HEADERS,
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      const location = upstream.headers.get('location');
      await upstream.body?.cancel().catch(() => {});
      if (!location || hop === maxRedirects) return null;
      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        return null;
      }
      continue;
    }

    return upstream;
  }

  return null;
}

/**
 * Stateless, HMAC-signed read-only streaming fallback for *.pinimg.com images.
 * Zero R2 or disk persistence; used when direct CDN loads stall, redirect, or are blocked.
 */
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const targetUrl = await verifyPinterestMediaProxyParams({
    url: sp.get('u'),
    exp: sp.get('exp'),
    sig: sp.get('sig'),
  });

  if (!targetUrl) {
    return NextResponse.json({ error: 'Invalid or expired media signature' }, { status: 403 });
  }

  const candidates = buildPinimgProxyCandidates(targetUrl);

  for (const candidate of candidates) {
    try {
      const upstream = await fetchPinimgWithSafeRedirects(candidate);
      if (!upstream || !upstream.ok || !upstream.body) {
        await upstream?.body?.cancel().catch(() => {});
        continue;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (!contentType.startsWith('image/') || contentType.includes('svg')) {
        await upstream.body.cancel().catch(() => {});
        continue;
      }

      return new NextResponse(upstream.body, {
        status: 200,
        headers: {
          'Content-Type': contentType,
          'Cache-Control': 'private, max-age=86400',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    } catch {
      // try next pinimg resolution fallback
    }
  }

  return NextResponse.json({ error: 'Upstream media unavailable' }, { status: 502 });
}
