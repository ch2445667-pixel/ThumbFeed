import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createMcpApiKey, listMcpKeysForUser } from '@/lib/mcpStore';
import { MCP_PERMISSION_IDS } from '@/lib/mcpTypes';
import {
  getClientIp,
  isAdminEmail,
  logSecurityEvent,
  requireUser,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
  preset: z.enum(['readonly', 'editor', 'custom']).default('readonly'),
  permissions: z.array(z.enum(MCP_PERMISSION_IDS)).optional(),
  expiresAt: z.string().trim().max(64).nullable().optional(),
});

export async function GET(req: NextRequest) {
  try {
    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-keys-get:${authResult.user.uid}`,
      limit: 120,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const isAdmin = isAdminEmail(authResult.user.email);
    const keys = await listMcpKeysForUser({ uid: authResult.user.uid, isAdmin });
    return NextResponse.json({ keys });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to load API keys');
  }
}

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const ip = getClientIp(req);
    const rl = await checkRateLimit({
      key: `mcp-keys-create:${authResult.user.uid}`,
      limit: 20,
      windowMs: 15 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const body = await req.json().catch(() => null);
    const parsed = createKeySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || 'Invalid API key payload' },
        { status: 400 }
      );
    }

    const ownerIsAdmin = isAdminEmail(authResult.user.email);
    const existingKeys = await listMcpKeysForUser({ uid: authResult.user.uid, isAdmin: false });
    if (existingKeys.length >= 25) {
      return NextResponse.json(
        { error: 'Maximum of 25 MCP API keys per user reached. Delete unused keys first.' },
        { status: 400 }
      );
    }

    const { key, secret } = await createMcpApiKey({
      name: parsed.data.name,
      ownerUid: authResult.user.uid,
      ownerEmail: authResult.user.email,
      ownerIsAdmin,
      preset: parsed.data.preset,
      permissions: parsed.data.permissions,
      expiresAt: parsed.data.expiresAt,
    });

    logSecurityEvent('mcp_key_created', {
      uid: authResult.user.uid,
      keyId: key.id,
      preset: key.preset,
      ip,
    });

    return NextResponse.json({ key, secret }, { status: 201 });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to create API key');
  }
}
