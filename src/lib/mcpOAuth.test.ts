import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { NextRequest } from 'next/server';
import {
  matchOAuthRedirectUri,
  validateCimdMetadataDocument,
  validateOAuthRedirectUri,
  verifyOAuthClientAuthentication,
  verifyPkceS256,
} from './mcpOAuthStore';
import {
  extractOAuthClientCredentials,
  JWT_BEARER_CLIENT_ASSERTION_TYPE,
} from './mcpOAuthHttp';
import {
  normalizeAndValidateResource,
  resolveOAuthPermissionsFromScopes,
} from './mcpOAuthScopes';

test('validateOAuthRedirectUri accepts exact HTTPS and loopback URIs and rejects wildcards', () => {
  assert.equal(
    validateOAuthRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect'),
    'https://chatgpt.com/connector_platform_oauth_redirect'
  );
  assert.equal(
    validateOAuthRedirectUri('https://claude.ai/api/mcp/auth_callback'),
    'https://claude.ai/api/mcp/auth_callback'
  );
  assert.equal(
    validateOAuthRedirectUri('http://127.0.0.1:54321/callback'),
    'http://127.0.0.1:54321/callback'
  );
  // Wildcards, plain http non-loopback, credentials, fragments, and private IPs must be rejected
  assert.equal(validateOAuthRedirectUri('https://chatgpt.com/*'), null);
  assert.equal(validateOAuthRedirectUri('http://example.com/callback'), null);
  assert.equal(validateOAuthRedirectUri('https://user:pass@chatgpt.com/cb'), null);
  assert.equal(validateOAuthRedirectUri('https://chatgpt.com/cb#frag'), null);
  assert.equal(validateOAuthRedirectUri('https://169.254.169.254/latest'), null);
  assert.equal(validateOAuthRedirectUri('javascript:alert(1)'), null);
});

test('matchOAuthRedirectUri enforces exact HTTPS match and RFC 8252 loopback port flexibility', () => {
  const registered = [
    'https://chatgpt.com/connector_platform_oauth_redirect',
    'http://127.0.0.1/callback',
  ];

  assert.equal(
    matchOAuthRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect', registered),
    'https://chatgpt.com/connector_platform_oauth_redirect'
  );
  assert.equal(
    matchOAuthRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect?extra=1', registered),
    null
  );
  assert.equal(
    matchOAuthRedirectUri('https://evil.com/connector_platform_oauth_redirect', registered),
    null
  );
  assert.equal(
    matchOAuthRedirectUri('http://127.0.0.1:49152/callback', registered),
    'http://127.0.0.1:49152/callback'
  );
  assert.equal(matchOAuthRedirectUri('http://127.0.0.1:49152/other', registered), null);
});

test('verifyPkceS256 validates RFC 7636 S256 challenges strictly', () => {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

  assert.equal(verifyPkceS256(verifier, challenge), true);
  assert.equal(verifyPkceS256(`${verifier}x`, challenge), false);
  assert.equal(verifyPkceS256('too-short', challenge), false);
});

test('resolveOAuthPermissionsFromScopes enforces admin vs non-admin bounds and client caps', () => {
  const adminRes = resolveOAuthPermissionsFromScopes({
    scopes: ['mcp:tools', 'mcp:write', 'offline_access'],
    ownerIsAdmin: true,
  });
  assert.equal(adminRes.permissions.includes('thumbnails:upload'), true);
  assert.equal(adminRes.permissions.includes('thumbnails:trash'), true);

  const memberRes = resolveOAuthPermissionsFromScopes({
    scopes: ['mcp:tools', 'mcp:write'],
    ownerIsAdmin: false,
  });
  assert.equal(memberRes.permissions.includes('thumbnails:read'), true);
  assert.equal(memberRes.permissions.includes('collections:manage'), true);
  assert.equal(memberRes.permissions.includes('thumbnails:upload'), false);
  assert.equal(memberRes.permissions.includes('thumbnails:trash'), false);

  const cappedRes = resolveOAuthPermissionsFromScopes({
    scopes: ['mcp:tools', 'mcp:write'],
    ownerIsAdmin: true,
    clientAllowedPermissions: ['thumbnails:read', 'app:stats'],
  });
  assert.deepEqual(cappedRes.permissions, ['thumbnails:read', 'app:stats']);
});

test('normalizeAndValidateResource accepts canonical MCP URL and rejects foreign targets', () => {
  const okDefault = normalizeAndValidateResource(undefined, 'https://thumbfeed.ai.studio');
  assert.equal(okDefault.ok, true);
  if (okDefault.ok) {
    assert.equal(okDefault.resource, 'https://thumbfeed.ai.studio/api/mcp');
  }

  const okExact = normalizeAndValidateResource(
    'https://thumbfeed.ai.studio/api/mcp',
    'https://thumbfeed.ai.studio'
  );
  assert.equal(okExact.ok, true);

  const badForeign = normalizeAndValidateResource(
    'https://attacker.example/api/mcp',
    'https://thumbfeed.ai.studio'
  );
  assert.equal(badForeign.ok, false);
});

test('validateCimdMetadataDocument supports ChatGPT private_key_jwt + none and Claude none, while rejecting shared-secret CIMD', () => {
  const chatgptRes = validateCimdMetadataDocument('https://chatgpt.com/oauth/client.json', {
    client_id: 'https://chatgpt.com/oauth/client.json',
    client_name: 'ChatGPT',
    client_uri: 'https://chatgpt.com/',
    redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
    token_endpoint_auth_signing_alg: 'RS256',
    jwks_uri: 'https://chatgpt.com/oauth/jwks.json',
  });
  assert.equal(chatgptRes.ok, true);
  if (chatgptRes.ok) {
    assert.equal(chatgptRes.client.tokenEndpointAuthMethod, 'private_key_jwt');
    assert.deepEqual(chatgptRes.client.supportedAuthMethods, ['private_key_jwt', 'none']);
    assert.equal(chatgptRes.client.jwksUri, 'https://chatgpt.com/oauth/jwks.json');
  }

  const claudeRes = validateCimdMetadataDocument('https://claude.ai/oauth/mcp-oauth-client-metadata', {
    client_id: 'https://claude.ai/oauth/mcp-oauth-client-metadata',
    client_name: 'Claude',
    client_uri: 'https://claude.ai',
    redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
    token_endpoint_auth_method: 'none',
  });
  assert.equal(claudeRes.ok, true);
  if (claudeRes.ok) {
    assert.deepEqual(claudeRes.client.supportedAuthMethods, ['none']);
  }

  const sharedSecretRejected = validateCimdMetadataDocument('https://bad.example/client.json', {
    client_id: 'https://bad.example/client.json',
    redirect_uris: ['https://bad.example/cb'],
    token_endpoint_auth_method: 'client_secret_post',
  });
  assert.equal(sharedSecretRejected.ok, false);

  const missingJwksRejected = validateCimdMetadataDocument('https://bad2.example/client.json', {
    client_id: 'https://bad2.example/client.json',
    redirect_uris: ['https://bad2.example/cb'],
    token_endpoint_auth_method: 'private_key_jwt',
  });
  assert.equal(missingJwksRejected.ok, false);
});

test('extractOAuthClientCredentials and verifyOAuthClientAuthentication verify private_key_jwt assertions', async () => {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { modulusLength: 2048 });
  const publicJwk = { ...(await exportJWK(publicKey)), kid: 'test-key-1', use: 'sig', alg: 'RS256' };
  const clientId = 'https://chatgpt.example/oauth/client.json';

  const validated = validateCimdMetadataDocument(clientId, {
    client_id: clientId,
    client_name: 'ChatGPT Test',
    redirect_uris: ['https://chatgpt.example/callback'],
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_signing_alg: 'RS256',
    jwks: { keys: [publicJwk] },
  });
  assert.equal(validated.ok, true);
  if (!validated.ok) return;

  const assertion = await new SignJWT({})
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key-1', typ: 'JWT' })
    .setIssuer(clientId)
    .setSubject(clientId)
    .setAudience('https://thumbfeed.ai.studio/api/oauth/token')
    .setJti(`jti_${crypto.randomUUID()}`)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

  const req = new NextRequest('https://thumbfeed.ai.studio/api/oauth/token', { method: 'POST' });
  const creds = extractOAuthClientCredentials(req, {
    grant_type: 'authorization_code',
    client_assertion_type: JWT_BEARER_CLIENT_ASSERTION_TYPE,
    client_assertion: assertion,
  });
  assert.equal(creds.ok, true);
  if (!creds.ok) return;
  assert.equal(creds.authMethodUsed, 'private_key_jwt');
  assert.equal(creds.clientId, clientId);

  const firstVerify = await verifyOAuthClientAuthentication({
    client: validated.client,
    creds,
    expectedAudiences: ['https://thumbfeed.ai.studio/api/oauth/token', 'https://thumbfeed.ai.studio'],
  });
  assert.equal(firstVerify.ok, true);

  // Replay of same jti must be rejected
  const replayVerify = await verifyOAuthClientAuthentication({
    client: validated.client,
    creds,
    expectedAudiences: ['https://thumbfeed.ai.studio/api/oauth/token', 'https://thumbfeed.ai.studio'],
  });
  assert.equal(replayVerify.ok, false);

  // Falling back to 'none' when client only supports private_key_jwt must be rejected
  const noneCreds = extractOAuthClientCredentials(req, { client_id: clientId });
  assert.equal(noneCreds.ok, true);
  if (noneCreds.ok) {
    const noneCheck = await verifyOAuthClientAuthentication({
      client: validated.client,
      creds: noneCreds,
      expectedAudiences: ['https://thumbfeed.ai.studio/api/oauth/token'],
    });
    assert.equal(noneCheck.ok, false);
  }
});
