import { NextRequest, NextResponse } from 'next/server';
import { requireUser } from '@/lib/serverAuth';
import {
  createPinterestOAuthState,
  getPinterestAppCredentials,
} from '@/lib/pinterestStore';
import {
  buildKnownRedirectUris,
  getRequestOrigin,
  pinterestErrorToResponse,
} from '@/lib/pinterestRequest';
import { buildPinterestAuthorizeUrl } from '@/lib/pinterestClient';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const creds = await getPinterestAppCredentials();
    if (!creds.appId || !creds.appSecret) {
      return NextResponse.json(
        {
          error:
            'Pinterest API credentials are not configured yet. Configure PINTEREST_APP_ID and PINTEREST_APP_SECRET or ask an admin to enter them in Settings → Pinterest.',
          code: 'missing_credentials',
        },
        { status: 400 }
      );
    }

    const origin = getRequestOrigin(req);
    const knownUris = buildKnownRedirectUris(req);
    const redirectUri = creds.redirectUriOverride || knownUris.current;

    const state = await createPinterestOAuthState({
      uid: authResult.user.uid,
      redirectUri,
      origin,
    });

    const authUrl = buildPinterestAuthorizeUrl({
      appId: creds.appId,
      redirectUri,
      state,
    });

    return NextResponse.json({
      authUrl,
      redirectUri,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
