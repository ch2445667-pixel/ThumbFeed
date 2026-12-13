import { NextRequest } from 'next/server';
import {
  EDITOR_PERMISSIONS,
  MCP_PERMISSION_IDS,
  McpPermission,
  McpServerSettings,
  NON_ADMIN_ALLOWED_PERMISSIONS,
  READ_ONLY_PERMISSIONS,
} from './mcpTypes';

export const OAUTH_SUPPORTED_SCOPES = [
  'mcp:tools',
  'mcp:read',
  'mcp:write',
  'offline_access',
  ...MCP_PERMISSION_IDS,
] as const;

export const OAUTH_PUBLIC_CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, MCP-Protocol-Version',
  'Access-Control-Max-Age': '600',
};

export function resolvePublicOrigin(req: NextRequest | Request): string {
  const xfHost = req.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  const xfProto = req.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const rawHost = xfHost || req.headers.get('host')?.split(',')[0]?.trim();

  if (rawHost && /^[a-zA-Z0-9.:-]+$/.test(rawHost)) {
    const isLocalHost =
      rawHost.startsWith('localhost') ||
      rawHost.startsWith('127.0.0.1') ||
      rawHost.startsWith('[::1]');
    const proto =
      xfProto === 'http' || xfProto === 'https'
        ? xfProto
        : isLocalHost
          ? 'http'
          : 'https';
    return `${proto}://${rawHost}`;
  }

  try {
    return new URL(req.url).origin;
  } catch {
    return 'http://localhost:3000';
  }
}

export function canonicalMcpResourceUrl(origin: string): string {
  return `${origin.replace(/\/+$/, '')}/api/mcp`;
}

export function normalizeAndValidateResource(
  rawResource: string | null | undefined,
  expectedOrigin: string
): { ok: true; resource: string } | { ok: false; error: string } {
  const canonical = canonicalMcpResourceUrl(expectedOrigin);
  if (!rawResource || !rawResource.trim()) {
    return { ok: true, resource: canonical };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawResource.trim());
  } catch {
    return { ok: false, error: 'Invalid resource URI format' };
  }

  if (parsed.hash || parsed.search || (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')) {
    return { ok: false, error: 'Invalid resource URI scheme or parameters' };
  }

  const expected = new URL(canonical);
  if (parsed.origin.toLowerCase() !== expected.origin.toLowerCase()) {
    return { ok: false, error: 'Requested resource does not belong to this ThumbFeed server' };
  }

  const normalizedPath = parsed.pathname.replace(/\/+$/, '') || '/';
  if (normalizedPath === '/api/mcp' || normalizedPath === '/') {
    return { ok: true, resource: canonical };
  }

  return { ok: false, error: 'Requested resource path is not a valid MCP endpoint' };
}

export function parseScopeString(rawScope?: string | null): string[] {
  if (!rawScope || typeof rawScope !== 'string') {
    return ['mcp:tools', 'mcp:read', 'offline_access'];
  }
  const tokens = rawScope
    .split(/\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return tokens.length > 0 ? Array.from(new Set(tokens)).slice(0, 32) : ['mcp:tools', 'mcp:read'];
}

export function resolveOAuthPermissionsFromScopes(params: {
  scopes: string[];
  ownerIsAdmin: boolean;
  clientAllowedPermissions?: McpPermission[] | null;
}): {
  permissions: McpPermission[];
  normalizedScopes: string[];
} {
  const permSet = new Set<McpPermission>(MCP_PERMISSION_IDS);
  const requested = new Set<McpPermission>();
  const scopes = params.scopes.length > 0 ? params.scopes : ['mcp:tools', 'mcp:read'];

  let sawKnownPermissionOrAlias = false;

  for (const s of scopes) {
    if (s === 'mcp:read') {
      sawKnownPermissionOrAlias = true;
      for (const p of READ_ONLY_PERMISSIONS) requested.add(p);
    } else if (s === 'mcp:write') {
      sawKnownPermissionOrAlias = true;
      for (const p of EDITOR_PERMISSIONS) requested.add(p);
    } else if (s === 'mcp:tools') {
      sawKnownPermissionOrAlias = true;
      for (const p of READ_ONLY_PERMISSIONS) requested.add(p);
      requested.add('collections:manage');
      if (params.ownerIsAdmin) {
        for (const p of EDITOR_PERMISSIONS) requested.add(p);
      }
    } else if (permSet.has(s as McpPermission)) {
      sawKnownPermissionOrAlias = true;
      requested.add(s as McpPermission);
    }
  }

  if (!sawKnownPermissionOrAlias) {
    for (const p of READ_ONLY_PERMISSIONS) requested.add(p);
    requested.add('collections:manage');
  }

  const clientCap =
    Array.isArray(params.clientAllowedPermissions) && params.clientAllowedPermissions.length > 0
      ? new Set<McpPermission>(params.clientAllowedPermissions)
      : null;

  const bounded = Array.from(requested).filter((p) => {
    if (!params.ownerIsAdmin && !NON_ADMIN_ALLOWED_PERMISSIONS.has(p)) return false;
    if (clientCap && !clientCap.has(p)) return false;
    return true;
  });

  const finalPermissions: McpPermission[] =
    bounded.length > 0
      ? bounded
      : ['thumbnails:read'];

  const cleanScopes = Array.from(
    new Set([
      ...scopes.filter((s) => (OAUTH_SUPPORTED_SCOPES as readonly string[]).includes(s)),
      ...finalPermissions,
    ])
  );

  return {
    permissions: finalPermissions,
    normalizedScopes: cleanScopes,
  };
}

export function buildOAuthProtectedResourceMetadata(
  origin: string,
  _settings: McpServerSettings
) {
  const resource = canonicalMcpResourceUrl(origin);
  return {
    resource,
    authorization_servers: [origin],
    bearer_methods_supported: ['header'],
    scopes_supported: [...OAUTH_SUPPORTED_SCOPES],
    resource_name: 'ThumbFeed Private MCP Server',
    resource_documentation: `${origin}/`,
  };
}

export function buildOAuthAuthorizationServerMetadata(
  origin: string,
  settings: McpServerSettings
) {
  return {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    revocation_endpoint: `${origin}/api/oauth/revoke`,
    jwks_uri: `${origin}/.well-known/jwks.json`,
    ...(settings.oauthAllowDynamicRegistration
      ? { registration_endpoint: `${origin}/api/oauth/register` }
      : {}),
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
      'private_key_jwt',
    ],
    token_endpoint_auth_signing_alg_values_supported: [
      'RS256',
      'RS384',
      'RS512',
      'ES256',
      'ES384',
      'ES512',
      'PS256',
      'PS384',
      'PS512',
    ],
    revocation_endpoint_auth_methods_supported: [
      'none',
      'client_secret_post',
      'client_secret_basic',
      'private_key_jwt',
    ],
    scopes_supported: [...OAUTH_SUPPORTED_SCOPES],
    client_id_metadata_document_supported: Boolean(settings.oauthAllowCimd),
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${origin}/`,
  };
}

export function buildMcpWwwAuthenticateHeader(
  origin: string,
  options?: {
    error?: 'invalid_token' | 'insufficient_scope' | 'invalid_request';
    errorDescription?: string;
    includeResourceMetadata?: boolean;
  }
): string {
  const parts: string[] = ['Bearer realm="ThumbFeed MCP"'];
  if (options?.includeResourceMetadata !== false) {
    parts.push(`resource_metadata="${origin}/.well-known/oauth-protected-resource/api/mcp"`);
    parts.push('scope="mcp:tools mcp:read"');
  }
  if (options?.error) {
    parts.push(`error="${options.error}"`);
  }
  if (options?.errorDescription) {
    const safeDesc = options.errorDescription.replace(/"/g, "'").slice(0, 140);
    parts.push(`error_description="${safeDesc}"`);
  }
  return parts.join(', ');
}
