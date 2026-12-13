import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireAdmin, requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  clearPinterestAppCredentials,
  savePinterestAppCredentials,
} from '@/lib/pinterestStore';
import {
  buildPublicPinterestConfig,
  pinterestErrorToResponse,
} from '@/lib/pinterestRequest';
import { isSafeExternalHttpUrl } from '@/lib/urlSafety';

export const dynamic = 'force-dynamic';

const saveCredentialsSchema = z.object({
  appId: z
    .string()
    .trim()
    .min(4, 'Pinterest App ID is required')
    .max(64)
    .regex(/^[a-zA-Z0-9_-]+$/, 'Pinterest App ID contains invalid characters'),
  appSecret: z
    .string()
    .trim()
    .min(8, 'Pinterest App Secret is required')
    .max(256),
  redirectUriOverride: z.string().trim().max(512).optional(),
});

export async function GET(req: NextRequest) {
  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const config = await buildPublicPinterestConfig(req, authResult.user);
    return NextResponse.json(config);
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = saveCredentialsSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid Pinterest credentials payload' },
        { status: 400 }
      );
    }

    const redirectOverride = parsed.data.redirectUriOverride?.trim() || '';
    if (redirectOverride && !isSafeExternalHttpUrl(redirectOverride)) {
      return NextResponse.json(
        { error: 'Redirect URI override must be a valid HTTP/HTTPS URL' },
        { status: 400 }
      );
    }

    await savePinterestAppCredentials({
      appId: parsed.data.appId,
      appSecret: parsed.data.appSecret,
      redirectUriOverride: redirectOverride || undefined,
      updatedBy: authResult.user.email,
    });

    const config = await buildPublicPinterestConfig(req, authResult.user);
    return NextResponse.json(config);
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}

export async function DELETE(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req, { requireJson: false });
  if (csrfError) return csrfError;

  const authResult = await requireAdmin(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    await clearPinterestAppCredentials();
    const config = await buildPublicPinterestConfig(req, authResult.user);
    return NextResponse.json(config);
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
