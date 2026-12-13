import { NextRequest, NextResponse } from 'next/server';
import { resolvePublicOrigin } from '@/lib/mcpOAuthScopes';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const origin = resolvePublicOrigin(req);
  const target = new URL('/oauth/authorize', origin);
  target.search = req.nextUrl.search;
  return NextResponse.redirect(target, 302);
}
