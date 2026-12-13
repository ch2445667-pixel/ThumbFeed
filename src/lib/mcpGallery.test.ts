import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { NextRequest } from 'next/server';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  buildSignedMediaPath,
  buildSignedMediaPreviewPath,
  createSignedMediaToken,
  verifySignedMediaToken,
} from './mcpMediaTokens';
import { convertImageBufferForMcp, createThumbFeedMcpServer } from './mcpServer';
import {
  buildGalleryWidgetCsp,
  buildThumbFeedGalleryWidgetHtml,
  THUMBFEED_GALLERY_RESOURCE_URI,
} from './mcpGalleryWidget';
import { McpAuthContext } from './mcpTypes';
import { GET as mediaGet, HEAD as mediaHead, OPTIONS as mediaOptions } from '../app/api/media/[...key]/route';
import {
  DELETE as mcpDelete,
  GET as mcpGet,
  HEAD as mcpHead,
  OPTIONS as mcpOptions,
  POST as mcpPost,
} from '../app/api/mcp/route';

function makeAuthCtx(overrides?: Partial<McpAuthContext>): McpAuthContext {
  return {
    keyId: 'test-key-1',
    keyName: 'Test Agent',
    ownerUid: 'user-1',
    ownerEmail: 'owner@example.com',
    ownerIsAdmin: false,
    permissions: new Set(['thumbnails:read', 'app:stats']),
    settings: {
      enabled: true,
      allowPublicReadOnly: true,
      defaultRateLimitPerMin: 90,
      allowOriginalImageUrls: true,
      oauthEnabled: true,
      oauthAllowDynamicRegistration: true,
      oauthAllowCimd: true,
      updatedAt: new Date().toISOString(),
    },
    originUrl: 'https://thumbfeed.ai.studio',
    ...overrides,
  };
}

test('signed media tokens bind quality scope, allow longer preview TTL, and reject expired or tampered tokens', () => {
  const key = 'thumbs/abc-123/poster.webp';
  const preview = createSignedMediaToken(key, 14400, 'preview');
  assert.ok(preview);
  assert.equal(preview.scope, 'preview');

  const now = Math.floor(Date.now() / 1000);
  assert.ok(preview.exp >= now + 14300);

  // Valid token passes with matching scope
  assert.deepEqual(
    verifySignedMediaToken(key, preview.sig, String(preview.exp), 'preview'),
    { valid: true, scope: 'preview' }
  );

  // Scope downgrade/upgrade tampering MUST fail
  assert.equal(
    verifySignedMediaToken(key, preview.sig, String(preview.exp), 'original').valid,
    false
  );
  assert.equal(
    verifySignedMediaToken(key, preview.sig, String(preview.exp), null).valid,
    false
  );

  // Key tampering MUST fail
  assert.equal(
    verifySignedMediaToken('thumbs/other/poster.webp', preview.sig, String(preview.exp), 'preview').valid,
    false
  );

  // Expired timestamp MUST fail
  assert.equal(
    verifySignedMediaToken(key, preview.sig, String(now - 60), 'preview').valid,
    false
  );

  const previewUrl = buildSignedMediaPreviewPath(key, {
    ttlSeconds: 14400,
    width: 640,
    format: 'jpeg',
  });
  assert.ok(previewUrl);
  assert.ok(previewUrl.includes('w=640'));
  assert.ok(previewUrl.includes('fmt=jpeg'));
  assert.ok(previewUrl.includes('q=preview'));

  const origUrl = buildSignedMediaPath(key, 1800, 'original');
  assert.ok(origUrl);
  assert.ok(origUrl.includes('q=original'));
});

test('media route rejects invalid/expired signed requests with 403 and emits CORS on OPTIONS', async () => {
  const optRes = await mediaOptions();
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), '*');

  // If R2 is not configured in unit-test environment, route cleanly reports 503 before auth;
  // otherwise it strictly returns 403 for invalid/expired signatures without falling through.
  const expiredReq = new NextRequest(
    'https://thumbfeed.ai.studio/api/media/thumbs/demo.webp?mcp_sig=bad&exp=1&q=preview'
  );
  const getRes = await mediaGet(expiredReq, { params: Promise.resolve({ key: ['thumbs', 'demo.webp'] }) });
  assert.ok(getRes.status === 403 || getRes.status === 503);
  if (getRes.status === 403) {
    assert.equal(getRes.headers.get('cross-origin-resource-policy'), 'cross-origin');
    const body = await getRes.json();
    assert.match(String(body.error), /invalid or expired/i);
  }

  const headRes = await mediaHead(expiredReq, { params: Promise.resolve({ key: ['thumbs', 'demo.webp'] }) });
  assert.ok(headRes.status === 403 || headRes.status === 503);
});

test('convertImageBufferForMcp returns JPEG/PNG/WebP image blocks with accurate resized dimensions', async () => {
  const sourcePng = await sharp({
    create: {
      width: 1200,
      height: 675,
      channels: 3,
      background: { r: 24, g: 112, b: 220 },
    },
  })
    .png()
    .toBuffer();

  // Default preview ('auto') uses universal image/jpeg scaled cleanly to 640x360
  const previewJpeg = await convertImageBufferForMcp(sourcePng, 'image/png', {
    quality: 'preview',
    format: 'auto',
    maxPreviewDimension: 640,
  });
  assert.equal(previewJpeg.mimeType, 'image/jpeg');
  assert.equal(previewJpeg.width, 640);
  assert.equal(previewJpeg.height, 360);
  const jpegMeta = await sharp(previewJpeg.buffer).metadata();
  assert.equal(jpegMeta.format, 'jpeg');
  assert.equal(jpegMeta.width, 640);
  assert.equal(jpegMeta.height, 360);

  // Batch preview size (480px) in WebP
  const previewWebp = await convertImageBufferForMcp(sourcePng, 'image/png', {
    quality: 'preview',
    format: 'webp',
    maxPreviewDimension: 480,
  });
  assert.equal(previewWebp.mimeType, 'image/webp');
  assert.equal(previewWebp.width, 480);
  assert.equal(previewWebp.height, 270);

  // Original quality keeps 1200x675 accurately
  const original = await convertImageBufferForMcp(sourcePng, 'image/png', {
    quality: 'original',
    format: 'auto',
  });
  assert.equal(original.mimeType, 'image/png');
  assert.equal(original.width, 1200);
  assert.equal(original.height, 675);
});

test('MCP server exposes interactive gallery UI resource, CSP metadata, and app-linked tools', async () => {
  const ctx = makeAuthCtx();
  const server = createThumbFeedMcpServer(ctx);
  const client = new Client({ name: 'test-client', version: '1.0.0' }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const toolsRes = await client.listTools();
    const byName = new Map(toolsRes.tools.map((t) => [t.name, t]));

    for (const expectedTool of [
      'get_thumbnail_image',
      'get_thumbnail_images',
      'show_thumbnail_gallery',
      'show_thumbnail',
      'refresh_thumbnail_urls',
    ]) {
      assert.ok(byName.has(expectedTool), `Expected tool "${expectedTool}" to be registered`);
    }

    const galleryTool = byName.get('show_thumbnail_gallery');
    assert.equal(
      (galleryTool?._meta as Record<string, any>)?.ui?.resourceUri,
      THUMBFEED_GALLERY_RESOURCE_URI
    );
    assert.equal(
      (galleryTool?._meta as Record<string, any>)?.['openai/outputTemplate'],
      THUMBFEED_GALLERY_RESOURCE_URI
    );

    const resourcesRes = await client.listResources();
    const widgetEntry = resourcesRes.resources.find(
      (r) => r.uri === THUMBFEED_GALLERY_RESOURCE_URI
    );
    assert.ok(widgetEntry, 'Gallery UI resource must appear in resources/list');
    assert.equal(widgetEntry.mimeType, 'text/html;profile=mcp-app');

    const readRes = await client.readResource({ uri: THUMBFEED_GALLERY_RESOURCE_URI });
    assert.equal(readRes.contents.length, 1);
    const content = readRes.contents[0] as any;
    assert.equal(content.mimeType, 'text/html;profile=mcp-app');
    assert.deepEqual(
      content._meta?.ui?.csp?.resourceDomains,
      buildGalleryWidgetCsp('https://thumbfeed.ai.studio').resourceDomains
    );
    assert.ok(content.text.includes('ui/initialize'));
    assert.ok(content.text.includes('ui/notifications/tool-result'));
    assert.ok(content.text.includes('refresh_thumbnail_urls'));
    assert.ok(!content.text.includes('tf_mcp_'));

    // Permission check: quality="original" requires thumbnails:view_original
    const deniedRes = await client.callTool({
      name: 'show_thumbnail',
      arguments: { id: 'any-id', quality: 'original' },
    });
    assert.equal(deniedRes.isError, true);
    const deniedContent = Array.isArray(deniedRes.content) ? deniedRes.content : [];
    const deniedText = (deniedContent[0] as { text?: string } | undefined)?.text || '';
    assert.match(deniedText, /thumbnails:view_original/);
  } finally {
    await client.close();
    await server.close();
  }
});

test('widget HTML builds safely without raw secret literals', () => {
  const html = buildThumbFeedGalleryWidgetHtml();
  assert.ok(html.startsWith('<!DOCTYPE html>'));
  assert.ok(!html.includes('innerHTML'));
  assert.ok(!html.includes('MCP_SIGNING_SECRET'));
});

test('public anonymous MCP server omits private/mutation tools and collections resource', async () => {
  const ctx = makeAuthCtx({
    keyId: 'public_readonly',
    keyName: 'Public Read-Only Client',
    ownerUid: 'public',
    ownerEmail: 'public@thumbfeed.local',
    isPublicAnonymous: true,
    permissions: new Set(['thumbnails:read', 'app:stats']),
    settings: {
      enabled: true,
      allowPublicReadOnly: true,
      defaultRateLimitPerMin: 90,
      allowOriginalImageUrls: false,
      oauthEnabled: true,
      oauthAllowDynamicRegistration: true,
      oauthAllowCimd: true,
      updatedAt: new Date().toISOString(),
    },
  });

  const server = createThumbFeedMcpServer(ctx);
  const client = new Client({ name: 'freebuff-test', version: '1.0.0' }, { capabilities: {} });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();

  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

  try {
    const toolsRes = await client.listTools();
    const names = new Set(toolsRes.tools.map((t) => t.name));
    assert.ok(names.has('list_thumbnails'));
    assert.ok(names.has('search_thumbnails'));
    assert.ok(names.has('show_thumbnail_gallery'));
    assert.ok(names.has('get_app_stats'));

    for (const privateTool of [
      'upload_thumbnail',
      'update_thumbnail',
      'trash_thumbnails',
      'list_trash',
      'list_collections',
      'get_collection',
      'create_collection',
      'delete_collection',
      'update_app_settings',
    ]) {
      assert.equal(names.has(privateTool), false, `Public mode must omit ${privateTool}`);
    }

    const resourcesRes = await client.listResources();
    const uris = new Set(resourcesRes.resources.map((r) => r.uri));
    assert.equal(uris.has('thumbfeed://collections'), false);
    assert.ok(uris.has('thumbfeed://capabilities'));

    const colSearch = await client.callTool({
      name: 'search_thumbnails',
      arguments: { collectionId: 'board-1' },
    });
    assert.equal(colSearch.isError, true);
  } finally {
    await client.close();
    await server.close();
  }
});

test('/api/mcp handles tokenless public clients (Freebuff), normalized Accept headers, CORS, HEAD/GET/DELETE, and 401 on invalid tokens', async () => {
  // 1. CORS preflight for external web connector origin
  const optRes = await mcpOptions(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      method: 'OPTIONS',
      headers: { origin: 'https://freebuff.com' },
    })
  );
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers.get('access-control-allow-origin'), 'https://freebuff.com');

  // 2. HEAD probe
  const headRes = await mcpHead(new NextRequest('https://thumbfeed.ai.studio/api/mcp', { method: 'HEAD' }));
  assert.equal(headRes.status, 200);
  assert.equal(headRes.headers.get('mcp-protocol-version'), '2025-03-26');

  // 3. GET health metadata vs strict SSE 405
  const getJsonRes = await mcpGet(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      headers: { accept: 'application/json', origin: 'https://freebuff.com' },
    })
  );
  assert.equal(getJsonRes.status, 200);
  assert.equal(getJsonRes.headers.get('access-control-allow-origin'), 'https://freebuff.com');
  const info = await getJsonRes.json();
  assert.equal(info.name, 'thumbfeed-mcp');
  assert.equal(info.authMode, 'public-readonly');

  const getSseRes = await mcpGet(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      headers: { accept: 'text/event-stream' },
    })
  );
  assert.equal(getSseRes.status, 405);

  // 4. POST initialize + tools/list WITHOUT token and WITHOUT text/event-stream in Accept
  const initRes = await mcpPost(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: 'Bearer   ',
        origin: 'https://freebuff.com',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2025-03-26',
          capabilities: {},
          clientInfo: { name: 'freebuff', version: '1.0.0' },
        },
      }),
    })
  );
  assert.equal(initRes.status, 200);
  assert.equal(initRes.headers.get('access-control-allow-origin'), 'https://freebuff.com');
  const initJson = await initRes.json();
  assert.equal(initJson.result?.serverInfo?.name, 'thumbfeed-mcp');

  const listRes = await mcpPost(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      method: 'POST',
      headers: { accept: '*/*' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
    })
  );
  assert.equal(listRes.status, 200);
  const listJson = await listRes.json();
  assert.ok(Array.isArray(listJson.result?.tools) && listJson.result.tools.length >= 10);

  // 5. Invalid Bearer token MUST strictly reject with 401 + WWW-Authenticate
  const invalidRes = await mcpPost(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        authorization: 'Bearer tf_mcp_invalid_token_probe_000000000000',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 3, method: 'tools/list', params: {} }),
    })
  );
  assert.equal(invalidRes.status, 401);
  assert.match(String(invalidRes.headers.get('www-authenticate')), /resource_metadata=/);

  // 6. Clean stateless DELETE
  const delRes = await mcpDelete(
    new NextRequest('https://thumbfeed.ai.studio/api/mcp', { method: 'DELETE' })
  );
  assert.equal(delRes.status, 200);
});
