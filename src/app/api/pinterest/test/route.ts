import { NextRequest, NextResponse } from 'next/server';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  getPinterestAppCredentials,
  getPinterestUserRecord,
  savePinterestUserRecord,
} from '@/lib/pinterestStore';
import {
  fetchAllPinterestBoards,
  fetchPinterestUserAccount,
  refreshPinterestAccessToken,
} from '@/lib/pinterestClient';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req, { requireJson: false });
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const record = await getPinterestUserRecord(authResult.user.uid, true);
    if (!record.token?.accessToken) {
      const creds = await getPinterestAppCredentials();
      if (!creds.appId || !creds.appSecret) {
        return NextResponse.json(
          {
            ok: false,
            code: 'missing_credentials',
            error: 'Pinterest App ID and App Secret are not configured.',
          },
          { status: 400 }
        );
      }
      return NextResponse.json(
        {
          ok: false,
          code: 'not_connected',
          error: 'Connect your Pinterest account first before testing the connection.',
        },
        { status: 401 }
      );
    }

    let token = record.token;
    const expiresAtMs = Date.parse(token.expiresAt);
    if (token.refreshToken && Number.isFinite(expiresAtMs) && expiresAtMs - Date.now() <= 60_000) {
      token = await refreshPinterestAccessToken(authResult.user.uid);
    }

    const apiEnv = token.apiEnvironment || 'production';
    let profile: Awaited<ReturnType<typeof fetchPinterestUserAccount>> | null = null;
    try {
      profile = await fetchPinterestUserAccount(token.accessToken, apiEnv);
      await savePinterestUserRecord({
        ...record,
        token: {
          ...token,
          accountUsername: profile.username || token.accountUsername,
          accountName: profile.name || token.accountName,
          accountProfileImage: profile.profileImage || token.accountProfileImage,
          accountType: profile.accountType || token.accountType,
        },
      });
    } catch {
      // Fallback: test boards endpoint if user_accounts:read wasn't granted
    }

    const { boards, rateLimit } = await fetchAllPinterestBoards(authResult.user.uid, {
      forceRefresh: true,
    });

    const envLabel = apiEnv === 'sandbox' ? 'Sandbox' : 'Production';
    return NextResponse.json({
      ok: true,
      username: profile?.username || token.accountUsername || null,
      boardCount: boards.length,
      apiEnvironment: apiEnv,
      rateLimit,
      message: `Connected cleanly (${envLabel} · ${boards.length} board${boards.length === 1 ? '' : 's'} accessible).`,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
