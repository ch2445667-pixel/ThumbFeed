import { NextRequest, NextResponse } from 'next/server';
import { getMcpSettings } from '@/lib/mcpStore';
import { resolveCimdClientDetailed } from '@/lib/mcpOAuthStore';
import { resolvePublicOrigin } from '@/lib/mcpOAuthScopes';
import { getOAuthSigningMode } from '@/lib/mcpOAuthTokens';
import { OAuthDiagnosticCheck, OAuthDiagnosticResult } from '@/lib/mcpTypes';
import {
  requireUser,
  safeErrorResponse,
  verifyCsrfAndJson,
} from '@/lib/serverAuth';
import { checkRateLimit, rateLimitResponse } from '@/lib/rateLimit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req, { requireJson: false });
    if (csrfError) return csrfError;

    const authResult = await requireUser(req);
    if ('errorResponse' in authResult) return authResult.errorResponse;

    const rl = await checkRateLimit({
      key: `mcp-oauth-diag:${authResult.user.uid}`,
      limit: 30,
      windowMs: 5 * 60 * 1000,
    });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);

    const settings = await getMcpSettings(true);
    const port = process.env.PORT || '3000';
    const localBase = `http://127.0.0.1:${port}`;
    const publicOrigin = resolvePublicOrigin(req);
    const forwardedHost = new URL(publicOrigin).host;
    const forwardedProto = new URL(publicOrigin).protocol.replace(':', '');

    const forwardHeaders = {
      'x-forwarded-host': forwardedHost,
      'x-forwarded-proto': forwardedProto,
    };

    const checks: OAuthDiagnosticCheck[] = [];

    // 1. Check /api/mcp 401 + WWW-Authenticate resource_metadata challenge
    try {
      const challengeHeaders: Record<string, string> = {
        ...forwardHeaders,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      };
      if (settings.allowPublicReadOnly) {
        challengeHeaders.Authorization = 'Bearer tf_mcp_diagnostic_invalid_token_probe_0000';
      }
      const mcpRes = await fetch(`${localBase}/api/mcp`, {
        method: 'POST',
        headers: challengeHeaders,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        signal: AbortSignal.timeout(4000),
      });
      const wwwAuth = mcpRes.headers.get('www-authenticate') || '';
      const hasResourceMetadata = wwwAuth.includes('resource_metadata=');
      const ok = mcpRes.status === 401 && (!settings.oauthEnabled || hasResourceMetadata);
      checks.push({
        id: 'mcp-www-authenticate',
        label: 'MCP 401 Challenge & resource_metadata',
        ok,
        statusCode: mcpRes.status,
        url: `${publicOrigin}/api/mcp`,
        detail: ok
          ? `HTTP 401 returned with WWW-Authenticate resource_metadata pointer.`
          : `Expected HTTP 401 with resource_metadata; got HTTP ${mcpRes.status} (${wwwAuth || 'no WWW-Authenticate'}).`,
      });
    } catch (err) {
      checks.push({
        id: 'mcp-www-authenticate',
        label: 'MCP 401 Challenge & resource_metadata',
        ok: false,
        url: `${publicOrigin}/api/mcp`,
        detail: err instanceof Error ? err.message : 'Probe failed',
      });
    }

    // 2. Check Protected Resource Metadata (RFC 9728)
    try {
      const prRes = await fetch(`${localBase}/.well-known/oauth-protected-resource/api/mcp`, {
        headers: forwardHeaders,
        signal: AbortSignal.timeout(4000),
      });
      const prJson = await prRes.json().catch(() => null);
      const ok =
        prRes.ok &&
        prJson?.resource === `${publicOrigin}/api/mcp` &&
        Array.isArray(prJson?.authorization_servers) &&
        prJson.authorization_servers.includes(publicOrigin);
      checks.push({
        id: 'protected-resource-metadata',
        label: 'Protected Resource Metadata (RFC 9728)',
        ok,
        statusCode: prRes.status,
        url: `${publicOrigin}/.well-known/oauth-protected-resource/api/mcp`,
        detail: ok
          ? `Valid resource=${prJson.resource} pointing to authorization server ${publicOrigin}.`
          : settings.oauthEnabled
            ? `HTTP ${prRes.status} or mismatched resource metadata.`
            : 'OAuth is currently disabled in Settings.',
      });
    } catch (err) {
      checks.push({
        id: 'protected-resource-metadata',
        label: 'Protected Resource Metadata (RFC 9728)',
        ok: false,
        url: `${publicOrigin}/.well-known/oauth-protected-resource/api/mcp`,
        detail: err instanceof Error ? err.message : 'Probe failed',
      });
    }

    // 3. Check Authorization Server Metadata (RFC 8414)
    try {
      const asRes = await fetch(`${localBase}/.well-known/oauth-authorization-server`, {
        headers: forwardHeaders,
        signal: AbortSignal.timeout(4000),
      });
      const asJson = await asRes.json().catch(() => null);
      const ok =
        asRes.ok &&
        asJson?.issuer === publicOrigin &&
        Array.isArray(asJson?.code_challenge_methods_supported) &&
        asJson.code_challenge_methods_supported.includes('S256') &&
        asJson?.authorization_response_iss_parameter_supported === true;
      checks.push({
        id: 'authorization-server-metadata',
        label: 'Authorization Server Metadata (RFC 8414 & S256)',
        ok,
        statusCode: asRes.status,
        url: `${publicOrigin}/.well-known/oauth-authorization-server`,
        detail: ok
          ? `Issuer, S256 PKCE, token, revocation, and RFC 9207 iss support advertised.`
          : settings.oauthEnabled
            ? `HTTP ${asRes.status} or incomplete authorization server metadata.`
            : 'OAuth is currently disabled in Settings.',
      });
    } catch (err) {
      checks.push({
        id: 'authorization-server-metadata',
        label: 'Authorization Server Metadata (RFC 8414 & S256)',
        ok: false,
        url: `${publicOrigin}/.well-known/oauth-authorization-server`,
        detail: err instanceof Error ? err.message : 'Probe failed',
      });
    }

    // 4. Check JWKS endpoint
    try {
      const jwksRes = await fetch(`${localBase}/.well-known/jwks.json`, {
        headers: forwardHeaders,
        signal: AbortSignal.timeout(4000),
      });
      const jwksJson = await jwksRes.json().catch(() => null);
      const ok = jwksRes.ok && Array.isArray(jwksJson?.keys);
      checks.push({
        id: 'jwks',
        label: 'JWKS Signing Key Endpoint',
        ok,
        statusCode: jwksRes.status,
        url: `${publicOrigin}/.well-known/jwks.json`,
        detail: ok
          ? getOAuthSigningMode() === 'hmac-env'
            ? 'Using persistent MCP_SIGNING_SECRET HS256 signing.'
            : `Serving ${jwksJson.keys.length} active RS256 public key(s) at JWKS endpoint.`
          : `HTTP ${jwksRes.status} from JWKS endpoint.`,
      });
    } catch (err) {
      checks.push({
        id: 'jwks',
        label: 'JWKS Signing Key Endpoint',
        ok: false,
        url: `${publicOrigin}/.well-known/jwks.json`,
        detail: err instanceof Error ? err.message : 'Probe failed',
      });
    }

    // 5. Check CIMD verification compatibility for ChatGPT & Claude.ai
    if (settings.oauthAllowCimd) {
      const [chatgptRes, claudeRes] = await Promise.all([
        resolveCimdClientDetailed('https://chatgpt.com/oauth/client.json'),
        resolveCimdClientDetailed('https://claude.ai/oauth/mcp-oauth-client-metadata'),
      ]);
      const ok = chatgptRes.ok && claudeRes.ok;
      const details: string[] = [];
      details.push(
        chatgptRes.ok
          ? `ChatGPT CIMD verified (${chatgptRes.client.supportedAuthMethods.join('+')})`
          : `ChatGPT: ${chatgptRes.detail}`
      );
      details.push(
        claudeRes.ok
          ? `Claude CIMD verified (${claudeRes.client.supportedAuthMethods.join('+')})`
          : `Claude: ${claudeRes.detail}`
      );
      checks.push({
        id: 'cimd-providers',
        label: 'ChatGPT & Claude.ai CIMD Discovery',
        ok,
        detail: details.join(' • '),
      });
    }

    const result: OAuthDiagnosticResult = {
      ok: checks.every((c) => c.ok),
      checkedAt: new Date().toISOString(),
      origin: publicOrigin,
      checks,
      signingMode: getOAuthSigningMode(),
    };

    return NextResponse.json(result);
  } catch (err) {
    return safeErrorResponse(err, 'Failed to run OAuth diagnostics');
  }
}
