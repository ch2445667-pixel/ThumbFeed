import { NextRequest, NextResponse } from 'next/server';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import { disconnectPinterestUser } from '@/lib/pinterestStore';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req, { requireJson: false });
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    await disconnectPinterestUser(authResult.user.uid);
    return NextResponse.json({
      ok: true,
      connected: false,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
