import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { requireUser, verifyCsrfAndJson } from '@/lib/serverAuth';
import { updatePinterestUserPreferences } from '@/lib/pinterestStore';
import { pinterestErrorToResponse } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

const preferencesPatchSchema = z.object({
  autoSyncEnabled: z.boolean().optional(),
  syncInterval: z.enum(['15m', '30m', '1h', '6h', '12h', '24h', 'manual']).optional(),
  layout: z.enum(['grid', 'masonry']).optional(),
  columns: z.number().int().min(2).max(6).optional(),
});

export async function PATCH(req: NextRequest) {
  const csrfError = verifyCsrfAndJson(req);
  if (csrfError) return csrfError;

  const authResult = await requireUser(req);
  if ('errorResponse' in authResult) return authResult.errorResponse;

  try {
    const body = await req.json().catch(() => null);
    const parsed = preferencesPatchSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid preferences payload' },
        { status: 400 }
      );
    }

    const updated = await updatePinterestUserPreferences(authResult.user.uid, parsed.data);
    return NextResponse.json({
      preferences: updated.preferences,
    });
  } catch (err) {
    return pinterestErrorToResponse(err);
  }
}
