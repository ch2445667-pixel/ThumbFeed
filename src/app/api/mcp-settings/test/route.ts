import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { getMcpSettings } from '@/lib/mcpStore';
import { MCP_TOOL_CATALOG } from '@/lib/mcpServer';
import {
  requireUser,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const testSchema = z.object({
  apiKey: z.string().trim().max(256).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-test:${authResult.user.uid}`,
      limit: 30,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const rawBody = await req.json().catch(() => ({}));
    const parsed = testSchema.safeParse(rawBody);
    const providedKey = parsed.success ? parsed.data.apiKey?.trim() : undefined;

    const settings = await getMcpSettings(true);
    const port = process.env.PORT || '3000';
    const localEndpoint = `http://127.0.0.1:${port}/api/mcp`;
    const start = Date.now();

    // 1. Verify unauthenticated probe (Accept: application/json) matches server policy
    const unauthRes = await fetch(localEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'thumbfeed-self-test', version: '1.0.0' },
        },
      }),
      signal: AbortSignal.timeout(5000),
    });

    if (!settings.enabled) {
      return NextResponse.json({
        ok: false,
        mode: 'disabled',
        statusCode: unauthRes.status,
        latencyMs: Date.now() - start,
        message: 'MCP server is currently disabled. Enable it above to accept agent connections.',
        toolCount: MCP_TOOL_CATALOG.length,
      });
    }

    if (!providedKey) {
      if (settings.allowPublicReadOnly) {
        const initJson = await unauthRes.json().catch(() => null);
        if (!unauthRes.ok || initJson?.error) {
          return NextResponse.json({
            ok: false,
            mode: 'public_readonly_handshake',
            statusCode: unauthRes.status,
            latencyMs: Date.now() - start,
            toolCount: MCP_TOOL_CATALOG.length,
            message:
              initJson?.error?.message ||
              `Public read-only probe failed with HTTP ${unauthRes.status}.`,
          });
        }

        const listRes = await fetch(localEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'Mcp-Protocol-Version': initJson?.result?.protocolVersion || '2025-03-26',
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 2,
            method: 'tools/list',
            params: {},
          }),
          signal: AbortSignal.timeout(6000),
        });
        const listJson = await listRes.json().catch(() => null);
        const publicToolsCount = Array.isArray(listJson?.result?.tools)
          ? listJson.result.tools.length
          : 0;

        return NextResponse.json({
          ok: listRes.ok && publicToolsCount > 0,
          mode: 'public_readonly_handshake',
          statusCode: listRes.status,
          latencyMs: Date.now() - start,
          protocolVersion: initJson?.result?.protocolVersion,
          serverInfo: initJson?.result?.serverInfo,
          toolCount: publicToolsCount,
          message: `Connected cleanly in ${Date.now() - start}ms! Public Read-Only mode is active for Freebuff & open clients (${publicToolsCount} read-only tools). Paste an API key to test full authenticated access.`,
        });
      }

      const gateOk = unauthRes.status === 401;
      return NextResponse.json({
        ok: gateOk,
        mode: 'health_check',
        statusCode: unauthRes.status,
        latencyMs: Date.now() - start,
        toolCount: MCP_TOOL_CATALOG.length,
        message: gateOk
          ? `MCP endpoint is online and properly rejecting unauthenticated requests (HTTP 401). Paste an API key to test a full authenticated handshake.`
          : `Unexpected HTTP ${unauthRes.status} from /api/mcp.`,
      });
    }

    // 2. Full authenticated JSON-RPC initialize + tools/list roundtrip with user-supplied key
    const initRes = await fetch(localEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${providedKey}`,
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'thumbfeed-connection-tester', version: '1.0.0' },
        },
      }),
      signal: AbortSignal.timeout(6000),
    });

    const initJson = await initRes.json().catch(() => null);
    if (!initRes.ok || initJson?.error) {
      return NextResponse.json({
        ok: false,
        mode: 'authenticated_handshake',
        statusCode: initRes.status,
        latencyMs: Date.now() - start,
        message: initJson?.error?.message || `Handshake failed with HTTP ${initRes.status}`,
      });
    }

    const listRes = await fetch(localEndpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        Authorization: `Bearer ${providedKey}`,
        'Mcp-Protocol-Version': initJson?.result?.protocolVersion || '2025-03-26',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/list',
        params: {},
      }),
      signal: AbortSignal.timeout(6000),
    });

    const listJson = await listRes.json().catch(() => null);
    const liveToolsCount = Array.isArray(listJson?.result?.tools) ? listJson.result.tools.length : 0;

    return NextResponse.json({
      ok: listRes.ok && liveToolsCount > 0,
      mode: 'authenticated_handshake',
      statusCode: listRes.status,
      latencyMs: Date.now() - start,
      protocolVersion: initJson?.result?.protocolVersion,
      serverInfo: initJson?.result?.serverInfo,
      toolCount: liveToolsCount,
      message: `Connected cleanly in ${Date.now() - start}ms! Negotiated MCP ${initJson?.result?.protocolVersion || 'latest'} with ${liveToolsCount} tools available.`,
    });
  } catch (err) {
    return safeErrorResponse(err, 'Connection test failed');
  }
}
