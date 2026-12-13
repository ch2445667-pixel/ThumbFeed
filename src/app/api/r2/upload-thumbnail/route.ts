import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import {
  MAX_BATCH_UPLOAD_ITEMS,
  MAX_UPLOAD_IMAGE_BYTES,
  processAndUploadThumbnails,
  uploadItemSchema,
  UploadItemInput,
} from '../../../../lib/thumbnailUploadService';
import {
  requireAdmin,
  verifyCsrfAndJson,
  getClientIp,
  logSecurityEvent,
  safeErrorResponse,
} from '../../../../lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '../../../../lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireAdmin(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `upload-thumb:${authResult.user.uid}`,
      limit: 40,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('rate_limit_exceeded', { endpoint: '/api/r2/upload-thumbnail', uid: authResult.user.uid, ip });
      return rateLimitResponse(rl.retryAfterSeconds);
    }

    const rawBody = await req.json().catch(() => null);
    if (!rawBody || typeof rawBody !== 'object') {
      return NextResponse.json({ error: 'Invalid JSON request body' }, { status: 400 });
    }

    const candidateItems = Array.isArray((rawBody as { items?: unknown }).items)
      ? (rawBody as { items: unknown[] }).items.slice(0, MAX_BATCH_UPLOAD_ITEMS)
      : [rawBody];

    if (candidateItems.length === 0) {
      return NextResponse.json({ error: 'No items to upload' }, { status: 400 });
    }

    const validatedItems: UploadItemInput[] = [];
    for (const rawItem of candidateItems) {
      const parsed = uploadItemSchema.safeParse(rawItem);
      if (!parsed.success) {
        return NextResponse.json(
          {
            error:
              parsed.error.issues[0]?.message ||
              'One or more thumbnail payloads contain invalid fields.',
          },
          { status: 400 }
        );
      }
      validatedItems.push(parsed.data);
    }

    const result = await processAndUploadThumbnails(validatedItems, {
      maxImageBytes: MAX_UPLOAD_IMAGE_BYTES,
    });

    if (result.catalogPersistFailed) {
      logSecurityEvent('upload_catalog_rollback', {
        uid: authResult.user.uid,
        rolledBackKeys: result.rolledBackKeys,
      });
      return NextResponse.json(
        { error: 'Failed to persist catalog metadata. Uploaded objects were rolled back.' },
        { status: 500 }
      );
    }

    logSecurityEvent('thumbnails_uploaded', {
      uid: authResult.user.uid,
      count: result.savedItems.length,
      warningsCount: result.warnings?.length || 0,
      ip,
    });

    return NextResponse.json({
      success: result.success,
      bucket: result.bucket,
      storageProvider: result.storageProvider,
      count: result.count,
      allDbSaved: result.allDbSaved,
      warnings: result.warnings,
      items: result.items,
    });
  } catch (err: unknown) {
    return safeErrorResponse(err, 'Failed to process thumbnail upload');
  }
}
