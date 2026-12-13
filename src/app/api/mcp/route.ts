import { NextRequest, NextResponse } from 'next/server';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createThumbFeedMcpServer } from '@/lib/mcpServer';
import { getMcpSettings, verifyMcpBearerToken } from '@/lib/mcpStore';
import {
  buildMcpWwwAuthenticateHeader,
  canonicalMcpResourceUrl,
  resolvePublicOrigin,
} from '@/lib/mcpOAuthScopes';
import { verifyMcpOAuthAccessToken } from '@/lib/mcpOAuthTokens';
import { McpAuthContext, McpPermission, McpServerSettings } from '@/lib/mcpTypes';
import { getClientIp, logSecurityEvent } from '@/lib/serverAuth';
import { checkRateLimit } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_MCP_BODY_BYTES = 16 * 1024 * 1024; // 16MB cap for base64 thumbnail uploads
const MCP_PROTOCOL_VERSION = '2025-03-26';

type ExtractedCredential =
  | { kind: 'none' }
  | { kind: 'invalid_header' }
  | { kind: 'token'; token: string };

function buildMcpCorsHeaders(req?: NextRequest | Request): Record<string, string> {
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers':
      'Content-Type, Authorization, Accept, X-API-Key, X-MCP-API-Key, Mcp-Session-Id, Mcp-Protocol-Version',
    'Access-Control-Expose-Headers': 'Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate',
    'Access-Control-Max-Age': '600',
  };

  const rawOrigin = (req?.headers.get('origin') || '').trim();
  if (rawOrigin) {
    try {
      const parsed = new URL(rawOrigin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        headers['Access-Control-Allow-Origin'] = parsed.origin;
        headers['Vary'] = 'Origin';
      }
    } catch {
      // Ignore malformed Origin header
    }
  }

  return headers;
}

function jsonRpcErrorResponse(
  status: number,
  code: number,
  message: string,
  req?: NextRequest | Request,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(
    {
      jsonrpc: '2.0',
      error: { code, message },
      id: null,
    },
    {
      status,
      headers: {
        'Cache-Control': 'no-store',
        ...buildMcpCorsHeaders(req),
        ...extraHeaders,
      },
    }
  );
}

function extractMcpCredential(req: NextRequest | Request): ExtractedCredential {
  const authHeader = (req.headers.get('authorization') || req.headers.get('Authorization') || '').trim();
  if (authHeader) {
    // Handle case-insensitive "Bearer <token>" or empty "Bearer" sent by optional-token UIs
    const bearerMatch = authHeader.match(/^bearer(?:\s+(.*))?$/i);
    if (!bearerMatch) {
      return { kind: 'invalid_header' };
    }
    const token = (bearerMatch[1] || '').trim();
    if (token) {
      return { kind: 'token', token };
    }
    // Empty "Bearer " falls through to check X-API-Key or anonymous mode
  }

  const apiKeyHeader = (
    req.headers.get('x-api-key') ||
    req.headers.get('x-mcp-api-key') ||
    ''
  ).trim();
  if (apiKeyHeader) {
    return { kind: 'token', token: apiKeyHeader };
  }

  return { kind: 'none' };
}

async function resolveMcpRequestAuth(
  req: NextRequest | Request,
  currentSettings: McpServerSettings,
  publicOrigin: string
): Promise<
  | { ok: true; authCtx: McpAuthContext; rateLimitKey: string }
  | { ok: false; response: NextResponse }
> {
  const cred = extractMcpCredential(req);
  const ip = getClientIp(req);

  if (cred.kind === 'invalid_header') {
    return {
      ok: false,
      response: jsonRpcErrorResponse(
        401,
        -32001,
        'Unsupported Authorization scheme: provide a Bearer token or X-API-Key header',
        req,
        {
          'WWW-Authenticate': buildMcpWwwAuthenticateHeader(publicOrigin, {
            error: 'invalid_token',
            errorDescription: 'Unsupported Authorization scheme',
            includeResourceMetadata: currentSettings.oauthEnabled,
          }),
        }
      ),
    };
  }

  if (cred.kind === 'none') {
    if (currentSettings.allowPublicReadOnly) {
      return {
        ok: true,
        rateLimitKey: `mcp:public:${ip}`,
        authCtx: {
          keyId: 'public_readonly',
          keyName: 'Public Read-Only Client',
          ownerUid: 'public',
          ownerEmail: 'public@thumbfeed.local',
          ownerIsAdmin: false,
          isPublicAnonymous: true,
          permissions: new Set<McpPermission>(['thumbnails:read', 'app:stats']),
          settings: {
            ...currentSettings,
            allowOriginalImageUrls: false,
          },
          originUrl: publicOrigin,
        },
      };
    }

    return {
      ok: false,
      response: jsonRpcErrorResponse(
        401,
        -32001,
        'Authentication required: provide an OAuth access token or ThumbFeed MCP API key',
        req,
        {
          'WWW-Authenticate': buildMcpWwwAuthenticateHeader(publicOrigin, {
            includeResourceMetadata: currentSettings.oauthEnabled,
          }),
        }
      ),
    };
  }

  const rawToken = cred.token;
  let keyId = '';
  let keyName = '';
  let ownerUid = '';
  let ownerEmail = '';
  let ownerIsAdmin = false;
  let permissionsList: McpPermission[] = [];
  let settings: McpServerSettings = currentSettings;

  if (rawToken.startsWith('tf_mcp_')) {
    const verification = await verifyMcpBearerToken(rawToken);
    if (!verification.ok || !verification.record || !verification.settings) {
      if (verification.reason === 'server_disabled') {
        return {
          ok: false,
          response: jsonRpcErrorResponse(
            503,
            -32002,
            'ThumbFeed MCP server is currently disabled in Settings.',
            req
          ),
        };
      }
      const reasonText =
        verification.reason === 'revoked'
          ? 'API key has been revoked'
          : verification.reason === 'expired'
            ? 'API key has expired'
            : 'Invalid API key';
      logSecurityEvent('mcp_auth_failed', {
        method: 'api_key',
        reason: verification.reason || 'invalid',
        ip,
      });
      return {
        ok: false,
        response: jsonRpcErrorResponse(401, -32001, reasonText, req, {
          'WWW-Authenticate': buildMcpWwwAuthenticateHeader(publicOrigin, {
            error: 'invalid_token',
            errorDescription: reasonText,
            includeResourceMetadata: currentSettings.oauthEnabled,
          }),
        }),
      };
    }

    keyId = verification.record.id;
    keyName = verification.record.name;
    ownerUid = verification.record.ownerUid;
    ownerEmail = verification.record.ownerEmail;
    ownerIsAdmin = verification.record.ownerIsAdmin;
    permissionsList = verification.record.permissions;
    settings = verification.settings;
  } else {
    const oauthVerification = await verifyMcpOAuthAccessToken({
      token: rawToken,
      expectedIssuer: publicOrigin,
      expectedAudience: canonicalMcpResourceUrl(publicOrigin),
    });

    if (
      !oauthVerification.ok ||
      !oauthVerification.grant ||
      !oauthVerification.permissions ||
      !oauthVerification.settings
    ) {
      if (oauthVerification.reason === 'server_disabled') {
        return {
          ok: false,
          response: jsonRpcErrorResponse(
            503,
            -32002,
            'ThumbFeed MCP server is currently disabled in Settings.',
            req
          ),
        };
      }
      const reasonText =
        oauthVerification.reason === 'oauth_disabled'
          ? 'OAuth authentication is disabled in Settings'
          : oauthVerification.reason === 'revoked'
            ? 'OAuth access has been revoked'
            : oauthVerification.reason === 'expired'
              ? 'OAuth access token has expired'
              : oauthVerification.reason === 'client_disabled'
                ? 'OAuth client has been disabled'
                : 'Invalid OAuth access token';
      logSecurityEvent('mcp_auth_failed', {
        method: 'oauth',
        reason: oauthVerification.reason || 'invalid_token',
        ip,
      });
      return {
        ok: false,
        response: jsonRpcErrorResponse(401, -32001, reasonText, req, {
          'WWW-Authenticate': buildMcpWwwAuthenticateHeader(publicOrigin, {
            error: 'invalid_token',
            errorDescription: reasonText,
            includeResourceMetadata: currentSettings.oauthEnabled,
          }),
        }),
      };
    }

    keyId = oauthVerification.grant.id;
    keyName = `${oauthVerification.grant.clientName} (OAuth)`;
    ownerUid = oauthVerification.grant.ownerUid;
    ownerEmail = oauthVerification.grant.ownerEmail;
    ownerIsAdmin = Boolean(oauthVerification.effectiveAdmin);
    permissionsList = oauthVerification.permissions;
    settings = oauthVerification.settings;
  }

  return {
    ok: true,
    rateLimitKey: `mcp:${keyId}`,
    authCtx: {
      keyId,
      keyName,
      ownerUid,
      ownerEmail,
      ownerIsAdmin,
      permissions: new Set<McpPermission>(permissionsList),
      settings,
      originUrl: publicOrigin,
    },
  };
}

export async function POST(req: NextRequest) {
  try {
    const contentLengthHeader = req.headers.get('content-length');
    if (contentLengthHeader && Number(contentLengthHeader) > MAX_MCP_BODY_BYTES) {
      return jsonRpcErrorResponse(
        413,
        -32000,
        'Request payload exceeds maximum 16MB limit',
        req
      );
    }

    const publicOrigin = resolvePublicOrigin(req);
    const currentSettings = await getMcpSettings(false);
    if (!currentSettings.enabled) {
      return jsonRpcErrorResponse(
        503,
        -32002,
        'ThumbFeed MCP server is currently disabled in Settings.',
        req
      );
    }

    const authResult = await resolveMcpRequestAuth(req, currentSettings, publicOrigin);
    if (!authResult.ok) return authResult.response;

    const rl = await checkRateLimit({
      key: authResult.rateLimitKey,
      limit: authResult.authCtx.settings.defaultRateLimitPerMin,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      logSecurityEvent('mcp_rate_limited', {
        keyId: authResult.authCtx.keyId,
        ip: getClientIp(req),
      });
      return jsonRpcErrorResponse(
        429,
        -32003,
        `Rate limit exceeded. Retry after ${rl.retryAfterSeconds}s.`,
        req,
        { 'Retry-After': String(rl.retryAfterSeconds) }
      );
    }

    const bodyBuffer = await req.arrayBuffer();
    if (bodyBuffer.byteLength > MAX_MCP_BODY_BYTES) {
      return jsonRpcErrorResponse(
        413,
        -32000,
        'Request payload exceeds maximum 16MB limit',
        req
      );
    }

    // Normalize Accept & Content-Type headers so generic HTTP/AI connectors (Freebuff, n8n, curl, etc.)
    // work seamlessly without hitting 406/415 rejections from strict Streamable HTTP transport checks.
    const normalizedHeaders = new Headers(req.headers);
    const rawAccept = (normalizedHeaders.get('accept') || '').toLowerCase();
    if (!rawAccept.includes('application/json') || !rawAccept.includes('text/event-stream')) {
      normalizedHeaders.set('accept', 'application/json, text/event-stream');
    }
    const rawContentType = (normalizedHeaders.get('content-type') || '').toLowerCase();
    if (!rawContentType || rawContentType.includes('text/plain')) {
      normalizedHeaders.set('content-type', 'application/json');
    }

    const transportReq = new Request(req.url, {
      method: 'POST',
      headers: normalizedHeaders,
      body: bodyBuffer,
    });

    const server = createThumbFeedMcpServer(authResult.authCtx);
    const transport = new WebStandardStreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
      enableJsonResponse: true,
      maxRequestBodySize: MAX_MCP_BODY_BYTES,
    });

    await server.connect(transport);
    try {
      const response = await transport.handleRequest(transportReq);
      const headers = new Headers(response.headers);
      headers.set('Cache-Control', 'no-store');
      // Echo the client's negotiated version when it sends one, so newer clients
      // are not pinned to this server's constant.
      const requestedProtocol = (req.headers.get('mcp-protocol-version') || '').trim();
      headers.set('Mcp-Protocol-Version', requestedProtocol || MCP_PROTOCOL_VERSION);
      for (const [k, v] of Object.entries(buildMcpCorsHeaders(req))) {
        headers.set(k, v);
      }
      return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
      });
    } finally {
      await transport.close().catch(() => {});
      await server.close().catch(() => {});
    }
  } catch (err) {
    console.error('[MCP POST Error]:', err);
    return jsonRpcErrorResponse(500, -32603, 'Internal MCP server error', req);
  }
}

export async function GET(req: NextRequest) {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const currentSettings = await getMcpSettings(false);
    if (!currentSettings.enabled) {
      return jsonRpcErrorResponse(
        503,
        -32002,
        'ThumbFeed MCP server is currently disabled in Settings.',
        req
      );
    }

    const authResult = await resolveMcpRequestAuth(req, currentSettings, publicOrigin);
    if (!authResult.ok) return authResult.response;

    const rl = await checkRateLimit({
      key: authResult.rateLimitKey,
      limit: authResult.authCtx.settings.defaultRateLimitPerMin,
      windowMs: 60 * 1000,
    });
    if (!rl.allowed) {
      return jsonRpcErrorResponse(
        429,
        -32003,
        `Rate limit exceeded. Retry after ${rl.retryAfterSeconds}s.`,
        req,
        { 'Retry-After': String(rl.retryAfterSeconds) }
      );
    }

    // Strict Streamable HTTP clients requesting an SSE stream receive 405 per MCP 2025-03-26 spec
    const accept = (req.headers.get('accept') || '').toLowerCase();
    const wantsPureSse =
      accept.includes('text/event-stream') &&
      !accept.includes('application/json') &&
      !accept.includes('*/*');
    if (wantsPureSse) {
      return NextResponse.json(
        {
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message:
              'SSE event stream is not offered on this stateless MCP endpoint; send JSON-RPC requests via POST.',
          },
          id: null,
        },
        {
          status: 405,
          headers: {
            Allow: 'GET, HEAD, POST, DELETE, OPTIONS',
            'Cache-Control': 'no-store',
            ...buildMcpCorsHeaders(req),
          },
        }
      );
    }

    return NextResponse.json(
      {
        name: 'thumbfeed-mcp',
        version: '1.0.0',
        status: 'available',
        transport: 'streamable-http',
        protocolVersion: MCP_PROTOCOL_VERSION,
        endpoint: canonicalMcpResourceUrl(publicOrigin),
        authMode: authResult.authCtx.isPublicAnonymous ? 'public-readonly' : 'authenticated',
        allowPublicReadOnly: currentSettings.allowPublicReadOnly,
        oauthEnabled: currentSettings.oauthEnabled,
        oauthProtectedResourceUrl: `${publicOrigin}/.well-known/oauth-protected-resource/api/mcp`,
        oauthAuthorizationServerUrl: `${publicOrigin}/.well-known/oauth-authorization-server`,
      },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
          ...buildMcpCorsHeaders(req),
        },
      }
    );
  } catch (err) {
    console.error('[MCP GET Error]:', err);
    return jsonRpcErrorResponse(500, -32603, 'Internal MCP server error', req);
  }
}

export async function HEAD(req: NextRequest) {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const currentSettings = await getMcpSettings(false);
    if (!currentSettings.enabled) {
      return new NextResponse(null, {
        status: 503,
        headers: {
          'Cache-Control': 'no-store',
          ...buildMcpCorsHeaders(req),
        },
      });
    }

    const authResult = await resolveMcpRequestAuth(req, currentSettings, publicOrigin);
    if (!authResult.ok) {
      return new NextResponse(null, {
        status: authResult.response.status,
        headers: authResult.response.headers,
      });
    }

    return new NextResponse(null, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        Allow: 'GET, HEAD, POST, DELETE, OPTIONS',
        'Mcp-Protocol-Version': MCP_PROTOCOL_VERSION,
        'Cache-Control': 'no-store',
        ...buildMcpCorsHeaders(req),
      },
    });
  } catch {
    return new NextResponse(null, {
      status: 500,
      headers: buildMcpCorsHeaders(req),
    });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const publicOrigin = resolvePublicOrigin(req);
    const currentSettings = await getMcpSettings(false);
    if (!currentSettings.enabled) {
      return jsonRpcErrorResponse(
        503,
        -32002,
        'ThumbFeed MCP server is currently disabled in Settings.',
        req
      );
    }

    const authResult = await resolveMcpRequestAuth(req, currentSettings, publicOrigin);
    if (!authResult.ok) return authResult.response;

    return NextResponse.json(
      { ok: true, stateless: true },
      {
        status: 200,
        headers: {
          'Cache-Control': 'no-store',
          ...buildMcpCorsHeaders(req),
        },
      }
    );
  } catch (err) {
    console.error('[MCP DELETE Error]:', err);
    return jsonRpcErrorResponse(500, -32603, 'Internal MCP server error', req);
  }
}

export async function OPTIONS(req: NextRequest) {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Cache-Control': 'public, max-age=600',
      ...buildMcpCorsHeaders(req),
    },
  });
}
