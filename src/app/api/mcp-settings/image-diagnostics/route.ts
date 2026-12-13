import { NextRequest, NextResponse } from 'next/server';
import { GetObjectCommand } from '@aws-sdk/client-s3';
import { z } from 'zod';
import { getMcpSettings } from '@/lib/mcpStore';
import { queryGalleryPage } from '@/lib/galleryService';
import { extractR2KeyFromUrl, getR2Client, getR2Config, isR2Configured } from '@/lib/r2';
import { buildSignedMediaPreviewPath } from '@/lib/mcpMediaTokens';
import { convertImageBufferForMcp } from '@/lib/mcpServer';
import {
  buildGalleryWidgetCsp,
  buildThumbFeedGalleryWidgetHtml,
  THUMBFEED_GALLERY_RESOURCE_URI,
} from '@/lib/mcpGalleryWidget';
import { resolvePublicOrigin } from '@/lib/mcpOAuthScopes';
import { isSafeExternalHttpUrl } from '@/lib/urlSafety';
import { readResponseBufferWithLimit, safeExternalFetch } from '@/lib/ssrfFetch';
import { requireUser, safeErrorResponse, verifyCsrfAndJson } from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const diagSchema = z.object({
  apiKey: z.string().trim().max(256).optional(),
});

export interface ImageDiagnosticCheck {
  id: string;
  label: string;
  ok: boolean;
  statusCode?: number;
  detail: string;
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-img-diag:${authResult.user.uid}`,
      limit: 20,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const rawBody = await req.json().catch(() => ({}));
    const parsed = diagSchema.safeParse(rawBody);
    const providedApiKey = parsed.success ? parsed.data.apiKey?.trim() : undefined;

    const settings = await getMcpSettings(true);
    const publicOrigin = resolvePublicOrigin(req);
    const port = process.env.PORT || '3000';
    const localBase = `http://127.0.0.1:${port}`;
    const checks: ImageDiagnosticCheck[] = [];

    // Locate a real sample thumbnail (prefer an R2-stored item so signed media delivery is directly probed)
    const samplePage = await queryGalleryPage({
      page: 0,
      pageSize: 20,
      sort: 'latest',
      search: '',
      niche: 'All',
      styles: [],
      colors: [],
      seed: 1,
    });
    const r2Item = samplePage.items.find(
      (it) => Boolean(extractR2KeyFromUrl(it.thumbSmallUrl || it.imageUrl))
    );
    const sampleItem = r2Item || samplePage.items[0] || null;

    // 1. Check AI vision base64 image block generation (get_thumbnail_image)
    if (!sampleItem) {
      checks.push({
        id: 'ai_vision_bytes',
        label: 'AI Vision Image Block (get_thumbnail_image)',
        ok: false,
        detail: 'No active thumbnails in the library to probe.',
      });
    } else {
      try {
        let sourceBuffer: Buffer | null = null;
        let sourceMime = 'image/jpeg';
        const r2Key = extractR2KeyFromUrl(sampleItem.thumbSmallUrl || sampleItem.imageUrl);
        if (r2Key && isR2Configured()) {
          const client = getR2Client();
          const { bucketName } = getR2Config();
          const obj = await client.send(
            new GetObjectCommand({ Bucket: bucketName, Key: r2Key })
          );
          if (obj.Body) {
            sourceBuffer = Buffer.from(await obj.Body.transformToByteArray());
            sourceMime = (obj.ContentType || 'image/jpeg').toLowerCase();
          }
        } else if (isSafeExternalHttpUrl(sampleItem.imageUrl)) {
          const res = await safeExternalFetch(sampleItem.imageUrl, { timeoutMs: 8000 });
          if (res.ok) {
            sourceMime = (res.headers.get('content-type') || 'image/jpeg').split(';')[0];
            sourceBuffer = await readResponseBufferWithLimit(res, 8 * 1024 * 1024);
          }
        }

        if (!sourceBuffer) {
          checks.push({
            id: 'ai_vision_bytes',
            label: 'AI Vision Image Block (get_thumbnail_image)',
            ok: false,
            detail: `Sample "${sampleItem.title}" bytes could not be read from storage.`,
          });
        } else {
          const converted = await convertImageBufferForMcp(sourceBuffer, sourceMime, {
            quality: 'preview',
            format: 'jpeg',
            maxPreviewDimension: 640,
          });
          const kb = Math.max(1, Math.round(converted.buffer.byteLength / 1024));
          checks.push({
            id: 'ai_vision_bytes',
            label: 'AI Vision Image Block (get_thumbnail_image)',
            ok: converted.buffer.byteLength > 0 && converted.mimeType === 'image/jpeg',
            detail: `Encoded ${converted.width ?? '?'}x${converted.height ?? '?'} ${
              converted.mimeType
            } (${kb} KB) for "${sampleItem.title}".`,
          });
        }
      } catch (err) {
        checks.push({
          id: 'ai_vision_bytes',
          label: 'AI Vision Image Block (get_thumbnail_image)',
          ok: false,
          detail: err instanceof Error ? err.message : 'Image encoding check failed.',
        });
      }
    }

    // 2. Signed External URL Probe (unauthenticated GET, verifying CORP: cross-origin & ACAO: *)
    const sampleR2Key = sampleItem
      ? extractR2KeyFromUrl(sampleItem.thumbSmallUrl || sampleItem.imageUrl)
      : null;

    if (!sampleR2Key) {
      checks.push({
        id: 'signed_url_delivery',
        label: 'Signed External Media URL (Unauthenticated GET)',
        ok: Boolean(sampleItem && isSafeExternalHttpUrl(sampleItem.imageUrl)),
        detail: sampleItem
          ? 'Sample item uses an external HTTPS URL rather than R2 /api/media delivery.'
          : 'No R2-backed thumbnail available to test /api/media signed delivery.',
      });
    } else {
      const signedPath = buildSignedMediaPreviewPath(sampleR2Key, {
        ttlSeconds: 14400,
        width: 640,
        format: 'jpeg',
      });
      if (!signedPath) {
        checks.push({
          id: 'signed_url_delivery',
          label: 'Signed External Media URL (Unauthenticated GET)',
          ok: false,
          detail: 'Failed to generate signed media path.',
        });
      } else {
        const mediaRes = await fetch(`${localBase}${signedPath}`, {
          method: 'GET',
          headers: {
            Origin: 'https://chatgpt.com',
            Accept: 'image/jpeg,image/webp,*/*',
          },
          redirect: 'manual',
          signal: AbortSignal.timeout(8000),
        });
        const ct = (mediaRes.headers.get('content-type') || '').toLowerCase();
        const corp = (mediaRes.headers.get('cross-origin-resource-policy') || '').toLowerCase();
        const acao = mediaRes.headers.get('access-control-allow-origin') || '';
        const bodyBytes = await mediaRes.arrayBuffer();
        const ok =
          mediaRes.status === 200 &&
          ct.startsWith('image/') &&
          !ct.includes('text/html') &&
          corp === 'cross-origin' &&
          acao === '*' &&
          bodyBytes.byteLength > 0;

        checks.push({
          id: 'signed_url_delivery',
          label: 'Signed External Media URL (Unauthenticated GET)',
          ok,
          statusCode: mediaRes.status,
          detail: ok
            ? `HTTP ${mediaRes.status} (${ct}, ${Math.round(
                bodyBytes.byteLength / 1024
              )} KB), CORP=${corp}, ACAO=${acao}.`
            : `HTTP ${mediaRes.status} ct=${ct || 'none'} corp=${corp || 'missing'} acao=${
                acao || 'missing'
              }.`,
        });

        // 3. Expired signature MUST fail with HTTP 403 (never fall through to serve raw image)
        const expiredUrl = new URL(`${localBase}${signedPath}`);
        expiredUrl.searchParams.set('exp', '1');
        const expiredRes = await fetch(expiredUrl.toString(), {
          method: 'GET',
          redirect: 'manual',
          signal: AbortSignal.timeout(5000),
        });
        const expiredBlocked = expiredRes.status === 403;
        checks.push({
          id: 'expired_url_rejected',
          label: 'Expired / Tampered Signature Gate (HTTP 403)',
          ok: expiredBlocked,
          statusCode: expiredRes.status,
          detail: expiredBlocked
            ? 'Expired mcp_sig strictly rejected with HTTP 403 (no login redirect or bypass).'
            : `Expected HTTP 403 for expired token, got HTTP ${expiredRes.status}.`,
        });
      }
    }

    // 4. MCP Apps UI Resource & CSP check
    const widgetHtml = buildThumbFeedGalleryWidgetHtml();
    const csp = buildGalleryWidgetCsp(publicOrigin);
    const hasOriginInCsp = csp.resourceDomains.includes(publicOrigin.replace(/\/+$/, ''));
    const hasWidgetHandshake =
      widgetHtml.includes('ui/initialize') &&
      widgetHtml.includes('ui/notifications/tool-result') &&
      widgetHtml.includes('refresh_thumbnail_urls');
    checks.push({
      id: 'mcp_apps_widget',
      label: 'MCP Apps Interactive Gallery (ui://widget)',
      ok: hasOriginInCsp && hasWidgetHandshake,
      detail: `Resource ${THUMBFEED_GALLERY_RESOURCE_URI} (text/html;profile=mcp-app), resourceDomains=[${csp.resourceDomains.join(
        ', '
      )}].`,
    });

    // 5. Optional end-to-end /api/mcp check when user provides an API key
    if (providedApiKey && settings.enabled) {
      const mcpRes = await fetch(`${localBase}/api/mcp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
          Authorization: `Bearer ${providedApiKey}`,
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 99,
          method: 'resources/read',
          params: { uri: THUMBFEED_GALLERY_RESOURCE_URI },
        }),
        signal: AbortSignal.timeout(6000),
      });
      const mcpJson = await mcpRes.json().catch(() => null);
      const mime = mcpJson?.result?.contents?.[0]?.mimeType;
      const readOk = mcpRes.ok && mime === 'text/html;profile=mcp-app';
      checks.push({
        id: 'mcp_live_resource_read',
        label: 'Live MCP resources/read Verification',
        ok: readOk,
        statusCode: mcpRes.status,
        detail: readOk
          ? `Authenticated /api/mcp served ${THUMBFEED_GALLERY_RESOURCE_URI} (${mime}).`
          : mcpJson?.error?.message || `HTTP ${mcpRes.status} from /api/mcp.`,
      });
    }

    const allOk = checks.every((c) => c.ok);
    const persistentSigning = (process.env.MCP_SIGNING_SECRET || '').trim().length >= 16;

    return NextResponse.json({
      ok: allOk,
      checkedAt: new Date().toISOString(),
      origin: publicOrigin,
      persistentSigning,
      checks,
      capabilitiesSummary: {
        aiVisualInspection: checks.find((c) => c.id === 'ai_vision_bytes')?.ok ?? false,
        signedExternalUrls: checks.find((c) => c.id === 'signed_url_delivery')?.ok ?? false,
        interactiveGalleryWidget: checks.find((c) => c.id === 'mcp_apps_widget')?.ok ?? false,
      },
    });
  } catch (err) {
    return safeErrorResponse(err, 'Image delivery diagnostics failed');
  }
}
