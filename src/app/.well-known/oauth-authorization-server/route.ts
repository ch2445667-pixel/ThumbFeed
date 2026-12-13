import { NextRequest, NextResponse } from 'next/server';
import { getMcpSettings } from '@/lib/mcpStore';
import {
  buildOAuthAuthorizationServerMetadata,
  OAUTH_PUBLIC_CORS_HEADERS,
  resolvePublicOrigin,
} from '@/lib/mcpOAuthScopes';
import { oauthOptionsResponse } from '@/lib/mcpOAuthHttp';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const settings = await getMcpSettings(false);
  if (!settings.enabled || !settings.oauthEnabled) {
    return NextResponse.json(
      { error: 'OAuth is currently disabled on this ThumbFeed MCP server.' },
      { status: 404, headers: { 'Cache-Control': 'no-store', ...OAUTH_PUBLIC_CORS_HEADERS } }
    );
  }
  const origin = resolvePublicOrigin(req);
  return NextResponse.json(buildOAuthAuthorizationServerMetadata(origin, settings), {
    status: 200,
    headers: {
      'Cache-Control': 'public, max-age=60',
      ...OAUTH_PUBLIC_CORS_HEADERS,
    },
  });
}

export async function OPTIONS() {
  return oauthOptionsResponse();
}
