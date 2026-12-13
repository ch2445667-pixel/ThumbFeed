import { decodeJwt } from 'jose';
import { NextRequest, NextResponse } from 'next/server';
import { OAUTH_PUBLIC_CORS_HEADERS } from './mcpOAuthScopes';

export const JWT_BEARER_CLIENT_ASSERTION_TYPE =
  'urn:ietf:params:oauth:client-assertion-type:jwt-bearer';

export function oauthJsonResponse(
  body: unknown,
  status = 200,
  extraHeaders?: Record<string, string>
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      Pragma: 'no-cache',
      ...OAUTH_PUBLIC_CORS_HEADERS,
      ...extraHeaders,
    },
  });
}

export function oauthErrorResponse(
  error: string,
  errorDescription: string,
  status = 400,
  extraHeaders?: Record<string, string>
): NextResponse {
  return oauthJsonResponse(
    {
      error,
      error_description: errorDescription,
    },
    status,
    extraHeaders
  );
}

export function oauthOptionsResponse(): NextResponse {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...OAUTH_PUBLIC_CORS_HEADERS,
    },
  });
}

export async function parseOAuthFormOrJson(
  req: NextRequest
): Promise<Record<string, string> | null> {
  const contentType = (req.headers.get('content-type') || '').toLowerCase();
  try {
    const rawText = await req.text();
    if (rawText.length > 64 * 1024) {
      return null;
    }

    if (contentType.includes('application/json')) {
      const parsed = rawText.trim() ? JSON.parse(rawText) : {};
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
        if (typeof v === 'string') out[k] = v;
        else if (typeof v === 'number' || typeof v === 'boolean') out[k] = String(v);
      }
      return out;
    }

    // Default to application/x-www-form-urlencoded per OAuth 2.1
    const params = new URLSearchParams(rawText);
    const out: Record<string, string> = {};
    for (const [k, v] of params.entries()) {
      out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

function safeFormDecode(val: string): string {
  try {
    return decodeURIComponent(val.replace(/\+/g, ' '));
  } catch {
    return val;
  }
}

export type ExtractedOAuthClientCredentials =
  | {
      ok: true;
      clientId: string;
      clientSecret?: string;
      clientAssertion?: string;
      authMethodUsed: 'basic' | 'post' | 'private_key_jwt' | 'none';
    }
  | { ok: false; error: string; description: string };

export function extractOAuthClientCredentials(
  req: NextRequest,
  body: Record<string, string>
): ExtractedOAuthClientCredentials {
  const authHeader = req.headers.get('authorization') || req.headers.get('Authorization') || '';
  const bodyClientId = (body.client_id || '').trim();
  const bodyClientSecret = body.client_secret;
  const assertionType = (body.client_assertion_type || '').trim();
  const clientAssertion = (body.client_assertion || '').trim();

  const hasBasic = authHeader.toLowerCase().startsWith('basic ');
  const hasAssertion = Boolean(assertionType || clientAssertion);

  if (hasBasic && hasAssertion) {
    return {
      ok: false,
      error: 'invalid_request',
      description: 'Multiple client authentication methods cannot be combined',
    };
  }

  if (hasAssertion) {
    if (assertionType !== JWT_BEARER_CLIENT_ASSERTION_TYPE || !clientAssertion) {
      return {
        ok: false,
        error: 'invalid_client',
        description: 'Unsupported or incomplete client_assertion authentication',
      };
    }
    if (typeof bodyClientSecret === 'string' && bodyClientSecret.length > 0) {
      return {
        ok: false,
        error: 'invalid_request',
        description: 'client_secret cannot be combined with client_assertion',
      };
    }

    // Read iss/sub solely to identify which client metadata/JWKS to resolve before signature verification
    let decoded: Record<string, unknown>;
    try {
      decoded = decodeJwt(clientAssertion) as Record<string, unknown>;
    } catch {
      return {
        ok: false,
        error: 'invalid_client',
        description: 'Malformed JWT in client_assertion',
      };
    }

    const iss = typeof decoded.iss === 'string' ? decoded.iss.trim() : '';
    const sub = typeof decoded.sub === 'string' ? decoded.sub.trim() : '';
    if (!iss || !sub || iss !== sub) {
      return {
        ok: false,
        error: 'invalid_client',
        description: 'client_assertion must include matching iss and sub claims',
      };
    }

    if (bodyClientId && bodyClientId !== sub) {
      return {
        ok: false,
        error: 'invalid_request',
        description: 'client_id does not match client_assertion subject',
      };
    }

    return {
      ok: true,
      clientId: sub,
      clientAssertion,
      authMethodUsed: 'private_key_jwt',
    };
  }

  if (hasBasic) {
    const encoded = authHeader.slice(6).trim();
    let decoded = '';
    try {
      decoded = Buffer.from(encoded, 'base64').toString('utf-8');
    } catch {
      return { ok: false, error: 'invalid_client', description: 'Invalid Basic authorization header' };
    }
    const colonIdx = decoded.indexOf(':');
    if (colonIdx === -1) {
      return { ok: false, error: 'invalid_client', description: 'Malformed Basic credentials' };
    }
    const basicClientId = safeFormDecode(decoded.slice(0, colonIdx)).trim();
    const basicClientSecret = safeFormDecode(decoded.slice(colonIdx + 1));

    if (!basicClientId) {
      return { ok: false, error: 'invalid_client', description: 'Missing client_id in Basic auth' };
    }

    if (bodyClientId && bodyClientId !== basicClientId) {
      return {
        ok: false,
        error: 'invalid_request',
        description: 'Conflicting client_id in Basic header and request body',
      };
    }

    return {
      ok: true,
      clientId: basicClientId,
      clientSecret: basicClientSecret,
      authMethodUsed: 'basic',
    };
  }

  if (!bodyClientId) {
    return { ok: false, error: 'invalid_request', description: 'client_id is required' };
  }

  if (typeof bodyClientSecret === 'string' && bodyClientSecret.length > 0) {
    return {
      ok: true,
      clientId: bodyClientId,
      clientSecret: bodyClientSecret,
      authMethodUsed: 'post',
    };
  }

  return {
    ok: true,
    clientId: bodyClientId,
    authMethodUsed: 'none',
  };
}
