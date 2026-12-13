import { NextRequest, NextResponse } from 'next/server';
import { GetObjectCommand, HeadObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import { getR2Client, isR2Configured, getR2Config } from '../../../../lib/r2';
import { getAllowedMediaKeys } from '../../../../lib/galleryService';
import { sanitizeMediaKey } from '../../../../lib/urlSafety';
import { verifySignedMediaToken } from '../../../../lib/mcpMediaTokens';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ALLOWED_WIDTHS = new Set([400, 640, 800]);
const MAX_VARIANT_CACHE_BYTES = 48 * 1024 * 1024;
const MAX_VARIANT_CACHE_ENTRIES = 240;

interface CachedVariant {
  buffer: Buffer;
  contentType: string;
  etag: string;
}

const variantCache = new Map<string, CachedVariant>();
let variantCacheBytes = 0;
const inFlightVariants = new Map<string, Promise<CachedVariant | null>>();

function getCachedVariant(cacheKey: string): CachedVariant | undefined {
  const hit = variantCache.get(cacheKey);
  if (!hit) return undefined;
  variantCache.delete(cacheKey);
  variantCache.set(cacheKey, hit);
  return hit;
}

function setCachedVariant(cacheKey: string, value: CachedVariant): void {
  if (value.buffer.byteLength > 2 * 1024 * 1024) return;
  const prev = variantCache.get(cacheKey);
  if (prev) {
    variantCacheBytes -= prev.buffer.byteLength;
    variantCache.delete(cacheKey);
  }
  while (
    variantCache.size >= MAX_VARIANT_CACHE_ENTRIES ||
    variantCacheBytes + value.buffer.byteLength > MAX_VARIANT_CACHE_BYTES
  ) {
    const oldestKey = variantCache.keys().next().value;
    if (oldestKey === undefined) break;
    const evicted = variantCache.get(oldestKey);
    variantCache.delete(oldestKey);
    if (evicted) variantCacheBytes -= evicted.buffer.byteLength;
  }
  variantCache.set(cacheKey, value);
  variantCacheBytes += value.buffer.byteLength;
}

function parseWidthParam(raw: string | null): number | null {
  if (!raw) return null;
  const n = Number(raw);
  return Number.isInteger(n) && ALLOWED_WIDTHS.has(n) ? n : null;
}

function parseFormatParam(
  raw: string | null,
  acceptHeader: string | null
): 'webp' | 'avif' | 'jpeg' | 'png' | null {
  if (!raw) return null;
  const normalized = raw.toLowerCase();
  if (
    normalized === 'webp' ||
    normalized === 'avif' ||
    normalized === 'jpeg' ||
    normalized === 'png'
  ) {
    return normalized;
  }
  if (normalized === 'jpg') return 'jpeg';
  if (normalized === 'auto') {
    const accept = (acceptHeader || '').toLowerCase();
    if (accept.includes('image/avif')) return 'avif';
    if (accept.includes('image/webp')) return 'webp';
    return 'jpeg';
  }
  return null;
}

function formatToMimeType(fmt: 'webp' | 'avif' | 'jpeg' | 'png'): string {
  if (fmt === 'avif') return 'image/avif';
  if (fmt === 'jpeg') return 'image/jpeg';
  if (fmt === 'png') return 'image/png';
  return 'image/webp';
}

function buildSecurityHeaders(
  contentType: string,
  options: {
    contentLength?: number;
    etag?: string;
    isSignedExternal: boolean;
    varyAccept?: boolean;
  }
): Headers {
  const headers = new Headers();
  headers.set('Content-Type', contentType);
  if (typeof options.contentLength === 'number' && options.contentLength >= 0) {
    headers.set('Content-Length', String(options.contentLength));
  }
  if (options.etag) {
    headers.set('ETag', options.etag);
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");

  if (options.isSignedExternal) {
    // Allow external AI clients & sandboxed MCP Apps iframes to embed/fetch signed URLs cleanly
    headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    headers.set('Access-Control-Allow-Origin', '*');
    headers.set('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
    headers.set('Cache-Control', 'public, max-age=300');
    headers.set('Vary', options.varyAccept ? 'Origin, Accept' : 'Origin');
  } else {
    // Existing same-origin website delivery stays locked down to same-origin
    headers.set('Cross-Origin-Resource-Policy', 'same-origin');
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
    if (options.varyAccept) {
      headers.set('Vary', 'Accept');
    }
  }
  return headers;
}

function decodeKeyPath(keySegments: string[] | string): string {
  const raw = Array.isArray(keySegments) ? keySegments.join('/') : String(keySegments || '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

async function authorizeMediaRequest(
  req: NextRequest,
  sanitizedKey: string,
  widthParam: number | null
): Promise<
  | { ok: true; isSignedExternal: boolean }
  | { ok: false; status: number; message: string }
> {
  const url = new URL(req.url);
  const sig = url.searchParams.get('mcp_sig');
  const exp = url.searchParams.get('exp');
  const q = url.searchParams.get('q');
  const hasSignedParams = sig !== null || exp !== null || q !== null;

  if (hasSignedParams) {
    const verification = verifySignedMediaToken(sanitizedKey, sig, exp, q);
    if (!verification.valid) {
      return {
        ok: false,
        status: 403,
        message: 'Signed media URL is invalid or expired.',
      };
    }

    // Preview tokens may only stream pre-sized small/* variants or resized w=400|640|800 previews
    if (
      verification.scope === 'preview' &&
      !sanitizedKey.startsWith('small/') &&
      !sanitizedKey.toLowerCase().endsWith('.gif') &&
      widthParam === null
    ) {
      return {
        ok: false,
        status: 403,
        message: 'Preview token requires a bounded preview width.',
      };
    }

    return { ok: true, isSignedExternal: true };
  }

  // Unsigned requests are strictly checked against active/indexed gallery keys
  const allowedKeys = await getAllowedMediaKeys();
  if (!allowedKeys.has(sanitizedKey)) {
    return { ok: false, status: 404, message: 'Not found' };
  }

  return { ok: true, isSignedExternal: false };
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
      'Access-Control-Allow-Headers': 'Accept, If-None-Match, Range',
      'Access-Control-Max-Age': '3600',
    },
  });
}

export async function HEAD(
  req: NextRequest,
  { params }: { params: Promise<{ key: string[] }> }
) {
  if (!isR2Configured()) {
    return new NextResponse(null, { status: 503 });
  }

  const { key } = await params;
  const sanitized = sanitizeMediaKey(decodeKeyPath(key));
  if (!sanitized) {
    return new NextResponse(null, { status: 403 });
  }

  const url = new URL(req.url);
  const widthParam = parseWidthParam(url.searchParams.get('w'));
  const formatParam = parseFormatParam(url.searchParams.get('fmt'), req.headers.get('accept'));
  const auth = await authorizeMediaRequest(req, sanitized, widthParam);
  if (!auth.ok) {
    return new NextResponse(null, {
      status: auth.status,
      headers: {
        'Cache-Control': 'no-store',
        ...(auth.status === 403
          ? {
              'Cross-Origin-Resource-Policy': 'cross-origin',
              'Access-Control-Allow-Origin': '*',
            }
          : {}),
      },
    });
  }

  try {
    const client = getR2Client();
    const { bucketName } = getR2Config();
    const head = await client.send(
      new HeadObjectCommand({
        Bucket: bucketName,
        Key: sanitized,
      })
    );
    const rawContentType = (head.ContentType || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!rawContentType.startsWith('image/') || rawContentType.includes('svg')) {
      return new NextResponse(null, { status: 403 });
    }

    const isGif = sanitized.toLowerCase().endsWith('.gif');
    const willTransform = Boolean((widthParam || formatParam) && !isGif);
    const effectiveContentType = willTransform
      ? formatToMimeType(formatParam || 'webp')
      : rawContentType;

    const headers = buildSecurityHeaders(effectiveContentType, {
      contentLength: willTransform ? undefined : head.ContentLength,
      etag: willTransform ? undefined : head.ETag,
      isSignedExternal: auth.isSignedExternal,
      varyAccept: willTransform,
    });
    const ifNoneMatch = req.headers.get('if-none-match');
    if (!willTransform && ifNoneMatch && head.ETag && ifNoneMatch === head.ETag) {
      return new NextResponse(null, { status: 304, headers });
    }
    return new NextResponse(null, { status: 200, headers });
  } catch (err: unknown) {
    const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
    if (e?.name === 'NotFound' || e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) {
      return new NextResponse(null, { status: 404 });
    }
    return new NextResponse(null, { status: 500 });
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ key: string[] }> }
) {
  if (!isR2Configured()) {
    return new NextResponse('Cloudflare R2 is not configured.', { status: 503 });
  }

  const { key: keySegments } = await params;
  const sanitized = sanitizeMediaKey(decodeKeyPath(keySegments));
  if (!sanitized) {
    return new NextResponse('Invalid or forbidden media key', { status: 403 });
  }

  try {
    const url = new URL(req.url);
    const widthParam = parseWidthParam(url.searchParams.get('w'));
    const formatParam = parseFormatParam(url.searchParams.get('fmt'), req.headers.get('accept'));

    const auth = await authorizeMediaRequest(req, sanitized, widthParam);
    if (!auth.ok) {
      return NextResponse.json(
        { error: auth.message },
        {
          status: auth.status,
          headers: {
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
            'Cross-Origin-Resource-Policy': 'cross-origin',
            'Access-Control-Allow-Origin': '*',
          },
        }
      );
    }

    const isGif = sanitized.toLowerCase().endsWith('.gif');
    const isSmallKey = sanitized.startsWith('small/');
    // Transform whenever width is requested on non-small/non-gif OR format conversion (e.g. JPEG fallback) is requested
    const shouldTransform = Boolean(
      !isGif && ((widthParam && !isSmallKey) || formatParam || (isSmallKey && widthParam && widthParam !== 640))
    );

    if (shouldTransform) {
      const targetFmt = formatParam || 'webp';
      const cacheKey = `${sanitized}|w=${widthParam || 0}|fmt=${targetFmt}`;
      const ifNoneMatch = req.headers.get('if-none-match');

      const cached = getCachedVariant(cacheKey);
      if (cached) {
        const headers = buildSecurityHeaders(cached.contentType, {
          contentLength: cached.buffer.byteLength,
          etag: cached.etag,
          isSignedExternal: auth.isSignedExternal,
          varyAccept: true,
        });
        if (ifNoneMatch && ifNoneMatch === cached.etag) {
          return new NextResponse(null, { status: 304, headers });
        }
        return new NextResponse(new Uint8Array(cached.buffer), { status: 200, headers });
      }

      let pending = inFlightVariants.get(cacheKey);
      if (!pending) {
        pending = (async () => {
          const client = getR2Client();
          const { bucketName } = getR2Config();
          const obj = await client.send(
            new GetObjectCommand({
              Bucket: bucketName,
              Key: sanitized,
            })
          );
          if (!obj.Body) return null;

          const rawContentType = (obj.ContentType || '').toLowerCase();
          if (!rawContentType.startsWith('image/') || rawContentType.includes('svg')) {
            throw new Error('FORBIDDEN_MEDIA_TYPE');
          }

          const rawBytes = await obj.Body.transformToByteArray();
          const sourceBuffer = Buffer.from(rawBytes);

          let pipeline = sharp(sourceBuffer).rotate();
          if (widthParam) {
            pipeline = pipeline.resize({
              width: widthParam,
              withoutEnlargement: true,
            });
          }

          let outBuffer: Buffer;
          const outContentType = formatToMimeType(targetFmt);
          if (targetFmt === 'avif') {
            outBuffer = await pipeline.avif({ quality: 68, effort: 3 }).toBuffer();
          } else if (targetFmt === 'jpeg') {
            outBuffer = await pipeline.jpeg({ quality: 84, progressive: true }).toBuffer();
          } else if (targetFmt === 'png') {
            outBuffer = await pipeline.png({ compressionLevel: 7 }).toBuffer();
          } else {
            outBuffer = await pipeline.webp({ quality: 84, effort: 3 }).toBuffer();
          }

          const etagBase = (obj.ETag || '').replace(/"/g, '') || sanitized;
          const etag = `"v-${etagBase}-w${widthParam || 0}-${targetFmt}"`;
          const variant: CachedVariant = {
            buffer: outBuffer,
            contentType: outContentType,
            etag,
          };
          setCachedVariant(cacheKey, variant);
          return variant;
        })().finally(() => {
          inFlightVariants.delete(cacheKey);
        });
        inFlightVariants.set(cacheKey, pending);
      }

      const variant = await pending;
      if (!variant) {
        return new NextResponse('Not found', { status: 404 });
      }
      const headers = buildSecurityHeaders(variant.contentType, {
        contentLength: variant.buffer.byteLength,
        etag: variant.etag,
        isSignedExternal: auth.isSignedExternal,
        varyAccept: true,
      });
      if (ifNoneMatch && ifNoneMatch === variant.etag) {
        return new NextResponse(null, { status: 304, headers });
      }
      return new NextResponse(new Uint8Array(variant.buffer), { status: 200, headers });
    }

    // Raw streaming path for full-resolution modal/download & pre-generated small/*.webp files
    const client = getR2Client();
    const { bucketName } = getR2Config();
    const ifNoneMatch = req.headers.get('if-none-match');

    const obj = await client.send(
      new GetObjectCommand({
        Bucket: bucketName,
        Key: sanitized,
        ...(ifNoneMatch ? { IfNoneMatch: ifNoneMatch } : {}),
      })
    );

    if (!obj.Body) {
      return new NextResponse('Not found', { status: 404 });
    }

    const rawContentType = (obj.ContentType || 'image/jpeg').split(';')[0].trim().toLowerCase();
    if (!rawContentType.startsWith('image/') || rawContentType.includes('svg')) {
      return new NextResponse('Forbidden media type', { status: 403 });
    }

    const webStream =
      typeof (obj.Body as { transformToWebStream?: () => ReadableStream }).transformToWebStream === 'function'
        ? (obj.Body as { transformToWebStream: () => ReadableStream }).transformToWebStream()
        : (obj.Body as unknown as ReadableStream);

    const headers = buildSecurityHeaders(rawContentType, {
      contentLength: obj.ContentLength,
      etag: obj.ETag,
      isSignedExternal: auth.isSignedExternal,
    });

    return new NextResponse(webStream, {
      status: 200,
      headers,
    });
  } catch (err: unknown) {
    const e = err as { name?: string; message?: string; $metadata?: { httpStatusCode?: number } };
    if (e?.message === 'FORBIDDEN_MEDIA_TYPE') {
      return new NextResponse('Forbidden media type', { status: 403 });
    }
    if (e?.$metadata?.httpStatusCode === 304 || e?.name === 'NotModified') {
      const headers = new Headers({
        'Cache-Control': 'public, max-age=300',
      });
      const etag = req.headers.get('if-none-match');
      if (etag) headers.set('ETag', etag);
      return new NextResponse(null, { status: 304, headers });
    }
    if (e?.name === 'NoSuchKey' || e?.$metadata?.httpStatusCode === 404) {
      return new NextResponse('Image not found', { status: 404 });
    }
    console.error('Error fetching object from Cloudflare R2:', err);
    return new NextResponse('Failed to retrieve image', { status: 500 });
  }
}
