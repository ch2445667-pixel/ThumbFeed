import { NextResponse } from 'next/server';
import { getPublicJwks } from '@/lib/mcpOAuthTokens';
import { OAUTH_PUBLIC_CORS_HEADERS } from '@/lib/mcpOAuthScopes';
import { oauthOptionsResponse } from '@/lib/mcpOAuthHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const jwks = await getPublicJwks();
  return NextResponse.json(jwks, {
    status: 200,
    headers: {
      'Cache-Control': 'public, max-age=300',
      ...OAUTH_PUBLIC_CORS_HEADERS,
    },
  });
}

export async function OPTIONS() {
  return oauthOptionsResponse();
}
