import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  clearUserSessionCache,
  getPinterestUserRecord,
  savePinterestUserRecord,
} from '@/lib/pinterestStore';
import {
  fetchAllPinterestBoards,
  verifyPinterestAccessToken,
} from '@/lib/pinterestClient';
import {
  buildPublicPinterestConfig,
  pinterestErrorToResponse,
} from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

const connectTokenSchema = z.object({
  accessToken: z
    .string()
    .trim()
    .min(12, 'Please paste a valid Pinterest access token.')
    .max(2048),
  apiEnvironment: z.enum(['auto', 'production', 'sandbox']).optional(),
});

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = connectTokenSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid access token payload' },
        { status: 400 }
      );
    }

    const uid = authResult.user.uid;
    const verified = await verifyPinterestAccessToken({
      accessToken: parsed.data.accessToken,
      preferredEnvironment: parsed.data.apiEnvironment || 'auto',
    });

    const now = Date.now();
    // Direct developer tokens generally remain active ~30 days unless revoked
    const expiresAt = new Date(now + 30 * 24 * 60 * 60 * 1000).toISOString();

    const existing = await getPinterestUserRecord(uid, true);
    clearUserSessionCache(uid);

    await savePinterestUserRecord({
      ...existing,
      token: {
        accessToken: parsed.data.accessToken.trim(),
        tokenType: 'bearer',
        scope: verified.scope,
        expiresAt,
        apiEnvironment: verified.apiEnvironment,
        authMethod: 'token',
        accountUsername: verified.profile.username,
        accountName: verified.profile.name,
        accountProfileImage: verified.profile.profileImage,
        accountType: verified.profile.accountType,
        connectedAt: new Date(now).toISOString(),
      },
      preferences: {
        ...existing.preferences,
        syncStatus: 'idle',
        lastSyncError: null,
      },
    });

    // Probe boards cleanly so the sidebar & Manage Boards modal are ready right away
    let boardCount = 0;
    try {
      const { boards } = await fetchAllPinterestBoards(uid, { forceRefresh: true });
      boardCount = boards.length;
    } catch {
      // Non-fatal if account has 0 boards or user opens Manage Boards later
    }

    const config = await buildPublicPinterestConfig(req, authResult.user);

    return NextResponse.json({
      ok: true,
      apiEnvironment: verified.apiEnvironment,
      username: verified.profile.username || null,
      boardCount,
      config,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
