import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import {
  clearUserSessionCache,
  consumePinterestOAuthState,
  getPinterestAppCredentials,
  getPinterestUserRecord,
  savePinterestUserRecord,
} from '@/lib/pinterestStore';
import {
  exchangePinterestCodeForTokens,
  fetchPinterestUserAccount,
  parseOAuthCallbackInput,
} from '@/lib/pinterestClient';
import {
  buildKnownRedirectUris,
  buildPublicPinterestConfig,
  pinterestErrorToResponse,
} from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

const completeOAuthSchema = z.object({
  callbackInput: z
    .string()
    .trim()
    .min(4, 'Paste the redirected callback URL or authorization code.')
    .max(4096),
});

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = completeOAuthSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid OAuth callback payload' },
        { status: 400 }
      );
    }

    const { code, state } = parseOAuthCallbackInput(parsed.data.callbackInput);
    const uid = authResult.user.uid;

    let redirectUri: string;
    if (state) {
      const stateRecord = await consumePinterestOAuthState(state);
      if (!stateRecord || stateRecord.uid !== uid) {
        return NextResponse.json(
          {
            error:
              'That callback URL expired or belongs to another session. Copy a fresh OAuth link and authorize again.',
            code: 'oauth_state_invalid',
          },
          { status: 400 }
        );
      }
      redirectUri = stateRecord.redirectUri;
    } else {
      const creds = await getPinterestAppCredentials();
      const knownUris = buildKnownRedirectUris(req);
      redirectUri = creds.redirectUriOverride || knownUris.current;
    }

    const token = await exchangePinterestCodeForTokens({
      code,
      redirectUri,
    });

    try {
      const profile = await fetchPinterestUserAccount(token.accessToken, 'production');
      token.accountUsername = profile.username;
      token.accountName = profile.name;
      token.accountProfileImage = profile.profileImage;
      token.accountType = profile.accountType;
    } catch {
      // Non-fatal if user_accounts:read wasn't returned immediately
    }

    clearUserSessionCache(uid);
    const existing = await getPinterestUserRecord(uid, true);
    await savePinterestUserRecord({
      ...existing,
      token,
      preferences: {
        ...existing.preferences,
        syncStatus: 'idle',
        lastSyncError: null,
      },
    });

    const config = await buildPublicPinterestConfig(req, authResult.user);

    return NextResponse.json({
      ok: true,
      username: token.accountUsername || null,
      config,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
