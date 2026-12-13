import assert from 'node:assert/strict';
import { after, describe, it } from 'node:test';
import {
  buildPinterestAuthorizeUrl,
  fetchPinterestBoardPinsPage,
  mergeAndDedupePins,
  normalizePinterestBoard,
  normalizePinterestPin,
  parseOAuthCallbackInput,
  PinterestApiError,
  verifyPinterestAccessToken,
} from './pinterestClient';
import {
  consumePinterestOAuthState,
  createPinterestOAuthState,
  disconnectPinterestUser,
  getPinterestUserRecord,
  getUserSessionCache,
  isAllowedPinimgMediaUrl,
  savePinterestUserRecord,
  signPinterestMediaProxyUrl,
  updatePinterestUserPreferences,
  verifyPinterestMediaProxyParams,
} from './pinterestStore';
import {
  DEFAULT_PINTEREST_PREFERENCES,
  getPinterestApiBase,
  getSyncIntervalMs,
  PINTEREST_API_BASE,
  PINTEREST_READ_ONLY_SCOPES,
  PINTEREST_SANDBOX_API_BASE,
} from './pinterestTypes';

const TEST_UID_A = 'pinterest_test_user_a_991';
const TEST_UID_B = 'pinterest_test_user_b_992';

after(async () => {
  await disconnectPinterestUser(TEST_UID_A).catch(() => {});
  await disconnectPinterestUser(TEST_UID_B).catch(() => {});
});

describe('Pinterest OAuth & Read-Only Scopes', () => {
  it('requests strictly read-only Pinterest v5 scopes and never write scopes', () => {
    const authUrl = buildPinterestAuthorizeUrl({
      appId: '1500001',
      redirectUri: 'https://thumbfeed.ai.studio/api/pinterest/oauth/callback',
      state: 'signed_state_abc',
    });

    const parsed = new URL(authUrl);
    assert.equal(parsed.origin, 'https://www.pinterest.com');
    assert.equal(parsed.pathname, '/oauth/');
    assert.equal(parsed.searchParams.get('response_type'), 'code');
    assert.equal(parsed.searchParams.get('client_id'), '1500001');
    assert.equal(
      parsed.searchParams.get('redirect_uri'),
      'https://thumbfeed.ai.studio/api/pinterest/oauth/callback'
    );
    const scopeStr = parsed.searchParams.get('scope') || '';
    assert.equal(scopeStr, PINTEREST_READ_ONLY_SCOPES.join(','));
    assert.equal(scopeStr.includes('write'), false);
  });

  it('creates, validates, and rejects tampered OAuth state payloads', async () => {
    const state = await createPinterestOAuthState({
      uid: TEST_UID_A,
      redirectUri: 'https://thumbfeed.ai.studio/api/pinterest/oauth/callback',
      origin: 'https://thumbfeed.ai.studio',
    });

    const tampered = `${state.slice(0, -4)}XXXX`;
    assert.equal(await consumePinterestOAuthState(tampered), null);

    const verified = await consumePinterestOAuthState(state);
    assert.notEqual(verified, null);
    assert.equal(verified?.uid, TEST_UID_A);
    assert.equal(
      verified?.redirectUri,
      'https://thumbfeed.ai.studio/api/pinterest/oauth/callback'
    );
  });
});

describe('Per-User Encryption, Isolation & Disconnect Wipe', () => {
  it('isolates encrypted tokens & preferences by uid and wipes cleanly on disconnect', async () => {
    await savePinterestUserRecord({
      uid: TEST_UID_A,
      token: {
        accessToken: 'pina_secret_a',
        refreshToken: 'pinr_secret_a',
        tokenType: 'bearer',
        scope: 'boards:read,pins:read',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        accountUsername: 'creator_a',
        connectedAt: new Date().toISOString(),
      },
      preferences: {
        ...DEFAULT_PINTEREST_PREFERENCES,
        selectedBoardIds: ['board_1'],
      },
      updatedAt: new Date().toISOString(),
    });

    await updatePinterestUserPreferences(TEST_UID_B, {
      selectedBoardIds: ['board_2'],
      syncInterval: '24h',
    });

    const recA = await getPinterestUserRecord(TEST_UID_A, true);
    const recB = await getPinterestUserRecord(TEST_UID_B, true);

    assert.equal(recA.token?.accessToken, 'pina_secret_a');
    assert.deepEqual(recA.preferences.selectedBoardIds, ['board_1']);
    assert.equal(recB.token, null);
    assert.deepEqual(recB.preferences.selectedBoardIds, ['board_2']);
    assert.equal(recB.preferences.syncInterval, '24h');

    const cacheA = getUserSessionCache(TEST_UID_A);
    cacheA.pinsByBoardId.set('board_1', [
      {
        id: 'pin_1',
        title: 'Test',
        boardId: 'board_1',
        boardIds: ['board_1'],
        boardNames: ['Board 1'],
        imageOriginalUrl: 'https://i.pinimg.com/originals/test.jpg',
        pinUrl: 'https://www.pinterest.com/pin/pin_1/',
      },
    ]);

    await disconnectPinterestUser(TEST_UID_A);
    const afterWipe = await getPinterestUserRecord(TEST_UID_A, true);
    assert.equal(afterWipe.token, null);
    assert.deepEqual(afterWipe.preferences.selectedBoardIds, []);
    assert.equal(getUserSessionCache(TEST_UID_A).pinsByBoardId.size, 0);
  });
});

describe('Pin & Board Normalization, Security & Deduplication', () => {
  it('blocks unsafe javascript:/private image and external link URLs', () => {
    const pin = normalizePinterestPin(
      {
        id: '9001',
        title: 'Unsafe Pin Test',
        link: 'javascript:alert(1)',
        media: {
          images: {
            originals: {
              width: 1000,
              height: 1500,
              url: 'https://i.pinimg.com/originals/ab/cd/ef.jpg',
            },
            '600x': { width: 600, height: 900, url: 'http://127.0.0.1/evil.jpg' },
          },
        },
      },
      'b1',
      'Design'
    );

    assert.notEqual(pin, null);
    assert.equal(pin?.imageOriginalUrl, 'https://i.pinimg.com/originals/ab/cd/ef.jpg');
    assert.equal(pin?.imageMediumUrl, 'https://i.pinimg.com/originals/ab/cd/ef.jpg');
    assert.equal(pin?.externalLink, undefined);
    assert.equal(pin?.pinUrl, 'https://www.pinterest.com/pin/9001/');
  });

  it('deduplicates 1,500+ overlapping pins across multiple boards while preserving multi-board membership', () => {
    const board1Pins = Array.from({ length: 1000 }, (_, i) => ({
      id: `pin_${i}`,
      title: `Pin ${i}`,
      boardId: 'b1',
      boardIds: ['b1'],
      boardNames: ['Thumbnails'],
      imageOriginalUrl: `https://i.pinimg.com/originals/${i}.jpg`,
      pinUrl: `https://www.pinterest.com/pin/pin_${i}/`,
    }));

    const board2Pins = Array.from({ length: 700 }, (_, i) => ({
      id: `pin_${500 + i}`,
      title: `Pin ${500 + i}`,
      boardId: 'b2',
      boardIds: ['b2'],
      boardNames: ['Typography'],
      imageOriginalUrl: `https://i.pinimg.com/originals/${500 + i}.jpg`,
      pinUrl: `https://www.pinterest.com/pin/pin_${500 + i}/`,
    }));

    const merged = mergeAndDedupePins([board1Pins, board2Pins]);
    assert.equal(merged.length, 1200);

    const overlapped = merged.find((p) => p.id === 'pin_600');
    assert.deepEqual(overlapped?.boardIds, ['b1', 'b2']);
    assert.deepEqual(overlapped?.boardNames, ['Thumbnails', 'Typography']);
  });

  it('normalizes Pinterest board metadata cleanly', () => {
    const board = normalizePinterestBoard({
      id: 'b_99',
      name: 'High CTR Reference',
      pin_count: 1524,
      privacy: 'PUBLIC',
      board_pins_modified_at: '2026-11-30T12:00:00Z',
      media: {
        image_cover_url: 'https://i.pinimg.com/400x300/cover.jpg',
      },
    });
    assert.equal(board?.pinCount, 1524);
    assert.equal(board?.boardPinsModifiedAt, '2026-11-30T12:00:00Z');
  });
});

describe('1,500+ Pin Bookmark Pagination & Rate Limit Handling', () => {
  it('paginates 1,500 pins in 6 pages of 250 and parses rate-limit headers', async () => {
    await savePinterestUserRecord({
      uid: TEST_UID_A,
      token: {
        accessToken: 'valid_test_token_123456',
        refreshToken: 'refresh_test_token',
        tokenType: 'bearer',
        scope: 'boards:read,pins:read',
        expiresAt: new Date(Date.now() + 3600_000).toISOString(),
        connectedAt: new Date().toISOString(),
      },
      preferences: { ...DEFAULT_PINTEREST_PREFERENCES },
      updatedAt: new Date().toISOString(),
    });

    const originalFetch = globalThis.fetch;
    let callCount = 0;

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === 'string' ? input : input.toString();
      assert.ok(urlStr.includes('/v5/boards/board_large/pins'));
      assert.ok(urlStr.includes('page_size=250'));

      const parsedUrl = new URL(urlStr);
      const bm = parsedUrl.searchParams.get('bookmark');
      const pageIdx = bm ? Number(bm.replace('page_', '')) : 0;
      callCount++;

      const items = Array.from({ length: 250 }, (_, j) => {
        const idNum = pageIdx * 250 + j + 1;
        return {
          id: `pin_${idNum}`,
          title: `Reference ${idNum}`,
          media: {
            images: {
              '600x': { width: 600, height: 900, url: `https://i.pinimg.com/600x/${idNum}.jpg` },
              originals: {
                width: 1200,
                height: 1800,
                url: `https://i.pinimg.com/originals/${idNum}.jpg`,
              },
            },
          },
        };
      });

      const nextBookmark = pageIdx < 5 ? `page_${pageIdx + 1}` : null;
      return new Response(JSON.stringify({ items, bookmark: nextBookmark }), {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'x-ratelimit-limit': '1000',
          'x-ratelimit-remaining': String(1000 - callCount),
          'x-ratelimit-reset': '45',
        },
      });
    }) as typeof fetch;

    try {
      const allFetched = [];
      let bookmark: string | null = null;
      let hasMore = true;
      let lastRateLimit = null;

      while (hasMore) {
        const res = await fetchPinterestBoardPinsPage({
          uid: TEST_UID_A,
          boardId: 'board_large',
          boardName: 'Large Board',
          bookmark,
          pageSize: 250,
        });
        allFetched.push(...res.pins);
        bookmark = res.nextBookmark;
        hasMore = res.hasMore;
        lastRateLimit = res.rateLimit;
      }

      assert.equal(callCount, 6);
      assert.equal(allFetched.length, 1500);
      assert.equal(lastRateLimit?.limit, 1000);
      assert.equal(lastRateLimit?.remaining, 994);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('classifies HTTP 429 rate-limit responses cleanly', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      return new Response(JSON.stringify({ message: 'Rate limit exceeded' }), {
        status: 429,
        headers: {
          'Content-Type': 'application/json',
          'retry-after': '120',
        },
      });
    }) as typeof fetch;

    try {
      let caught: unknown = null;
      try {
        await fetchPinterestBoardPinsPage({
          uid: TEST_UID_A,
          boardId: 'board_429',
          boardName: 'Rate Limited Board',
        });
      } catch (err) {
        caught = err;
      }
      assert.ok(caught instanceof PinterestApiError);
      assert.equal(caught.code, 'rate_limited');
      assert.equal(caught.retryAfterSeconds, 120);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('defaults sync interval to 24 hours (86,400,000 ms)', () => {
    assert.equal(DEFAULT_PINTEREST_PREFERENCES.syncInterval, '24h');
    assert.equal(getSyncIntervalMs('24h'), 24 * 60 * 60 * 1000);
    assert.equal(getSyncIntervalMs('manual'), null);
  });
});

describe('Direct Token Auto-Detection, Manual Callback Parsing & Media Proxy Safety', () => {
  it('routes between Production and Sandbox API v5 bases cleanly', () => {
    assert.equal(getPinterestApiBase('production'), PINTEREST_API_BASE);
    assert.equal(getPinterestApiBase('sandbox'), PINTEREST_SANDBOX_API_BASE);
    assert.equal(getPinterestApiBase(undefined), PINTEREST_API_BASE);
  });

  it('auto-detects Sandbox token when production rejects 401 and sandbox succeeds', async () => {
    const originalFetch = globalThis.fetch;
    const calledUrls: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      calledUrls.push(url);
      if (url.startsWith(PINTEREST_API_BASE)) {
        return new Response(JSON.stringify({ code: 2, message: 'Authentication failed.' }), {
          status: 401,
        });
      }
      return new Response(
        JSON.stringify({
          username: 'sandbox_designer',
          business_name: 'Sandbox Studio',
          account_type: 'BUSINESS',
        }),
        { status: 200, headers: { 'x-oauth-scopes': 'boards:read,pins:read' } }
      );
    }) as typeof fetch;

    try {
      const result = await verifyPinterestAccessToken({
        accessToken: 'pina_sandbox_token_123456',
        preferredEnvironment: 'auto',
      });
      assert.equal(result.apiEnvironment, 'sandbox');
      assert.equal(result.profile.username, 'sandbox_designer');
      assert.equal(calledUrls.length, 2);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('parses callback URLs, query strings, raw codes, and OAuth errors accurately', () => {
    const fromFullUrl = parseOAuthCallbackInput(
      'https://thumbfeed.ai.studio/api/pinterest/oauth/callback?code=auth_code_999&state=st_abc'
    );
    assert.deepEqual(fromFullUrl, { code: 'auth_code_999', state: 'st_abc' });

    const fromRawCode = parseOAuthCallbackInput('raw_code_1234567');
    assert.deepEqual(fromRawCode, { code: 'raw_code_1234567' });

    assert.throws(
      () =>
        parseOAuthCallbackInput(
          'https://thumbfeed.ai.studio/api/pinterest/oauth/callback?error=access_denied'
        ),
      PinterestApiError
    );
  });

  it('enforces pinimg.com allowlist and HMAC signature verification for fallback proxy', async () => {
    assert.equal(isAllowedPinimgMediaUrl('https://i.pinimg.com/originals/aa/bb/cc.jpg'), true);
    assert.equal(isAllowedPinimgMediaUrl('https://127.0.0.1/secret.jpg'), false);
    assert.equal(isAllowedPinimgMediaUrl('http://i.pinimg.com/originals/aa/bb/cc.jpg'), false);
    assert.equal(isAllowedPinimgMediaUrl('https://evil.com/x.jpg'), false);

    const signed = await signPinterestMediaProxyUrl('https://i.pinimg.com/600x/test.jpg');
    assert.notEqual(signed, undefined);
    const parsed = new URL(`https://thumbfeed.local${signed}`);
    const verified = await verifyPinterestMediaProxyParams({
      url: parsed.searchParams.get('u'),
      exp: parsed.searchParams.get('exp'),
      sig: parsed.searchParams.get('sig'),
    });
    assert.equal(verified, 'https://i.pinimg.com/600x/test.jpg');

    const tampered = await verifyPinterestMediaProxyParams({
      url: 'https://i.pinimg.com/600x/other.jpg',
      exp: parsed.searchParams.get('exp'),
      sig: parsed.searchParams.get('sig'),
    });
    assert.equal(tampered, null);
  });
});

describe('Public Pinterest Link & Board Extractor (Non-API)', () => {
  it('extracts single pin ignoring CSS sprites and handling content-first meta attributes', async () => {
    const { parsePinterestPageHtml } = await import('./extractorsService');
    const html = `
      <html>
        <head>
          <style>.btn{background:url(https://i.pinimg.com/originals/d5/3b/01/d53b014d86a6b6761bf649a0ed813c2b.png)}</style>
          <meta content="https://i.pinimg.com/736x/a7/66/56/a76656e966b1958f568d63c3f1c05aec.jpg" data-app="true" name="og:image" property="og:image"/>
          <meta content="Goodbye Live Tweeting &amp; Design Tips | Pinterest" data-app="true" name="og:title" property="og:title"/>
          <meta content="https://www.pinterest.com/kentbrew/" data-app="true" property="pinterestapp:pinner"/>
        </head>
        <body>
          <script>{"title":"Goodbye Live Tweeting &amp; Design Tips","seoUrl":"/pin/99360735500167749/","imageLargeUrl":"https://i.pinimg.com/1200x/a7/66/56/a76656e966b1958f568d63c3f1c05aec.jpg","__typename":"Pin"}</script>
        </body>
      </html>
    `;

    const items = parsePinterestPageHtml(html, 'https://www.pinterest.com/pin/99360735500167749/');
    assert.equal(items.length, 1);
    assert.equal(items[0].id, 'pin-99360735500167749');
    assert.equal(
      items[0].imageUrl,
      'https://i.pinimg.com/1200x/a7/66/56/a76656e966b1958f568d63c3f1c05aec.jpg'
    );
    assert.equal(items[0].imageUrl.includes('d5/3b/01'), false);
    assert.equal(items[0].title, 'Goodbye Live Tweeting & Design Tips');
    assert.equal(items[0].creator, 'kentbrew');
  });

  it('extracts multiple pins from public Pinterest board __PWS_INITIAL_PROPS__', async () => {
    const { parsePinterestPageHtml } = await import('./extractorsService');
    const boardHtml = `
      <html>
        <head><title>Thumbnail Refs | Pinterest</title></head>
        <body>
          <script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify({
            initialReduxState: {
              boards: {
                b1: { id: 'b1', name: 'Thumbnail Refs', owner: { full_name: 'Studio Team' } },
              },
              feeds: {
                'boardfeed:b1': [{ id: 'p_1' }, { id: 'p_2' }],
              },
              pins: {
                p_1: {
                  id: '111222333',
                  title: 'Bold Face Close-up',
                  images: {
                    '736x': { url: 'https://i.pinimg.com/736x/11/22/33/11223344.jpg' },
                    orig: { url: 'https://i.pinimg.com/originals/11/22/33/11223344.jpg' },
                  },
                },
                p_2: {
                  id: 'e1_opaqueNodeId',
                  images: {
                    '736x': { url: 'https://i.pinimg.com/736x/aa/bb/cc/aabbccdd.jpg' },
                  },
                },
              },
            },
          })}</script>
        </body>
      </html>
    `;

    const items = parsePinterestPageHtml(boardHtml, 'https://www.pinterest.com/studioteam/thumbnail-refs/');
    assert.equal(items.length, 2);
    assert.equal(items[0].imageUrl, 'https://i.pinimg.com/originals/11/22/33/11223344.jpg');
    assert.equal(items[0].url, 'https://www.pinterest.com/pin/111222333/');
    assert.equal(items[0].creator, 'Studio Team');
    assert.equal(items[1].id, 'pin-e1_opaqueNodeId');
    assert.equal(items[1].title, 'Thumbnail Refs #2');
  });

  it('handles direct i.pinimg.com URLs and rejects unsafe non-Pinterest URLs', async () => {
    const { extractPinterestPins } = await import('./extractorsService');
    const direct = await extractPinterestPins({
      text: 'i.pinimg.com/236x/a7/66/56/a76656e966b1958f568d63c3f1c05aec.jpg',
    });
    assert.equal(direct.items.length, 1);
    assert.equal(
      direct.items[0].imageUrl,
      'https://i.pinimg.com/736x/a7/66/56/a76656e966b1958f568d63c3f1c05aec.jpg'
    );

    const blocked = await extractPinterestPins({
      text: 'http://127.0.0.1:8080/pin/123 https://evil.com/pin/123',
    });
    assert.equal(blocked.items.length, 0);
    assert.ok(blocked.error);
  });
});

describe('Instant Pinterest Client Cache & Batch Proxy Signing Performance', () => {
  it('skips redundant re-sync on cold server restart when client cache is fresh within 24h interval', async () => {
    const { resolveStaleBoardsWithClientCache } = await import('./pinterestClientCache');
    const now = Date.now();
    const cachedPins = [
      {
        id: 'p1',
        title: 'Ref 1',
        boardId: 'b1',
        boardIds: ['b1'],
        boardNames: ['Board 1'],
        imageOriginalUrl: 'https://i.pinimg.com/originals/1.jpg',
        pinUrl: 'https://www.pinterest.com/pin/p1/',
      },
    ];

    const freshRes = resolveStaleBoardsWithClientCache({
      selectedBoardIds: ['b1'],
      serverStaleBoardIds: ['b1'],
      cachedSnapshot: {
        uid: TEST_UID_A,
        config: null,
        selectedBoards: [{ id: 'b1', name: 'Board 1', pinCount: 1 }],
        pins: cachedPins,
        syncedBoardIds: ['b1'],
        lastSyncAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        cachedAt: now - 2 * 60 * 60 * 1000,
      },
      autoSyncEnabled: true,
      syncInterval: '24h',
      lastSyncAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
      now,
    });
    assert.equal(freshRes.canUseClientPins, true);
    assert.deepEqual(freshRes.boardsNeedingSync, []);

    const partialRes = resolveStaleBoardsWithClientCache({
      selectedBoardIds: ['b1', 'b2'],
      serverStaleBoardIds: ['b1', 'b2'],
      cachedSnapshot: {
        uid: TEST_UID_A,
        config: null,
        selectedBoards: [{ id: 'b1', name: 'Board 1', pinCount: 1 }],
        pins: cachedPins,
        syncedBoardIds: ['b1'],
        lastSyncAt: new Date(now - 2 * 60 * 60 * 1000).toISOString(),
        cachedAt: now - 2 * 60 * 60 * 1000,
      },
      autoSyncEnabled: true,
      syncInterval: '24h',
      now,
    });
    assert.equal(partialRes.canUseClientPins, true);
    assert.deepEqual(partialRes.boardsNeedingSync, ['b2']);

    const expiredRes = resolveStaleBoardsWithClientCache({
      selectedBoardIds: ['b1'],
      serverStaleBoardIds: ['b1'],
      cachedSnapshot: {
        uid: TEST_UID_A,
        config: null,
        selectedBoards: [{ id: 'b1', name: 'Board 1', pinCount: 1 }],
        pins: cachedPins,
        syncedBoardIds: ['b1'],
        lastSyncAt: new Date(now - 25 * 60 * 60 * 1000).toISOString(),
        cachedAt: now - 25 * 60 * 60 * 1000,
      },
      autoSyncEnabled: true,
      syncInterval: '24h',
      now,
    });
    assert.equal(expiredRes.canUseClientPins, true);
    assert.deepEqual(expiredRes.boardsNeedingSync, ['b1']);
  });

  it('batch-signs 1,500 pin proxy URLs validly via attachPinProxyUrls', async () => {
    const { attachPinProxyUrls } = await import('./pinterestClient');
    const pins = Array.from({ length: 1500 }, (_, i) => ({
      id: `fast_${i}`,
      title: `Pin ${i}`,
      boardId: 'b1',
      boardIds: ['b1'],
      boardNames: ['Fast'],
      imageMediumUrl: `https://i.pinimg.com/600x/${i}.jpg`,
      imageOriginalUrl: `https://i.pinimg.com/originals/${i}.jpg`,
      pinUrl: `https://www.pinterest.com/pin/fast_${i}/`,
    }));

    const enriched = await attachPinProxyUrls(pins);
    assert.equal(enriched.length, 1500);
    assert.ok(enriched[0].proxyMediumUrl?.includes('/api/pinterest/media?'));
    const parsed = new URL(`https://thumbfeed.local${enriched[0].proxyMediumUrl}`);
    const verified = await verifyPinterestMediaProxyParams({
      url: parsed.searchParams.get('u'),
      exp: parsed.searchParams.get('exp'),
      sig: parsed.searchParams.get('sig'),
    });
    assert.equal(verified, 'https://i.pinimg.com/600x/0.jpg');

    // Verify signed proxy URL remains valid for 24h+ (> 24 hours, 25h TTL)
    const expMs = Number(parsed.searchParams.get('exp'));
    const nowMs = Date.now();
    assert.ok(expMs - nowMs > 24 * 60 * 60 * 1000);
    assert.ok(expMs - nowMs <= 25 * 60 * 60 * 1000 + 5000);
  });

  it('extracts modern Relay v3GetPinQueryv2 VideoPin & StoryPin without grabbing creator _RS avatars', async () => {
    const { parsePinterestPageHtml } = await import('./extractorsService');
    const relayPayload = {
      data: {
        __typename: 'Pin',
        entityId: '597571444322585367',
        seoUrl: '/pin/597571444322585367/',
        title: 'Clean Dark Studio Setup',
        nativeCreator: {
          __typename: 'User',
          fullName: 'Studio Creator',
          imageLargeUrl: 'https://i.pinimg.com/140x140_RS/aa/bb/cc/avatar_should_be_ignored.jpg',
        },
        imageSpec_orig: {
          url: 'https://i.pinimg.com/originals/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.jpg',
        },
        imageSpec_736x: {
          url: 'https://i.pinimg.com/736x/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.jpg',
        },
        videos: {
          videoList: {
            V_720P: {
              thumbnail:
                'https://i.pinimg.com/videos/thumbnails/originals/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.0000000.jpg',
            },
          },
        },
      },
    };
    const html = `
      <html>
        <head><title>Pin | Pinterest</title></head>
        <body>
          <script>window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("v3GetPinQueryv2", ${JSON.stringify(relayPayload)});</script>
        </body>
      </html>
    `;

    const pins = parsePinterestPageHtml(html, 'https://www.pinterest.com/pin/597571444322585367/');
    assert.equal(pins.length, 1);
    assert.equal(pins[0].id, 'pin-597571444322585367');
    assert.equal(
      pins[0].imageUrl,
      'https://i.pinimg.com/originals/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.jpg'
    );
    assert.equal(pins[0].creator, 'Studio Creator');
    assert.equal(
      (pins[0].fallbackImageUrls || []).some((u) => u.includes('_RS')),
      false
    );
    assert.ok(
      pins[0].fallbackImageUrls?.includes(
        'https://i.pinimg.com/736x/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.jpg'
      )
    );
    assert.ok(
      pins[0].fallbackImageUrls?.includes(
        'https://i.pinimg.com/videos/thumbnails/originals/5e/5e/1f/5e5e1fdc664ce69d7203d1b682742844.0000000.jpg'
      )
    );
  });

  it('extracts multiple board pins from Relay hydration excluding _RS avatars and custom_covers', async () => {
    const { parsePinterestPageHtml } = await import('./extractorsService');
    const relayBoardPayload = {
      data: {
        feed: {
          items: [
            {
              __typename: 'Pin',
              entityId: '1001001001',
              title: 'Hero Contrast Study',
              pinner: {
                username: 'curated',
                imageLargeUrl: 'https://i.pinimg.com/75x75_RS/11/11/11/avatar.jpg',
              },
              imageSpec_736x: {
                url: 'https://i.pinimg.com/736x/12/34/56/123456abcdef.jpg',
              },
            },
            {
              __typename: 'Pin',
              entityId: '2002002002',
              storyPinData: {
                pages: [
                  {
                    image: {
                      images: {
                        originals: {
                          url: 'https://i.pinimg.com/originals/65/43/21/654321fedcba.png',
                        },
                      },
                    },
                  },
                ],
              },
            },
          ],
        },
      },
    };
    const html = `
      <html>
        <head>
          <meta property="og:title" content="Thumbnail Layouts | Pinterest" />
          <meta property="og:image" content="https://i.pinimg.com/custom_covers/200x150/999999.jpg" />
        </head>
        <body>
          <script>window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("v3BoardFeedQuery", ${JSON.stringify(relayBoardPayload)});</script>
        </body>
      </html>
    `;

    const pins = parsePinterestPageHtml(html, 'https://www.pinterest.com/curated/thumbnail-layouts/');
    assert.equal(pins.length, 2);
    assert.equal(pins[0].imageUrl, 'https://i.pinimg.com/736x/12/34/56/123456abcdef.jpg');
    assert.equal(pins[1].imageUrl, 'https://i.pinimg.com/originals/65/43/21/654321fedcba.png');
    assert.equal(pins[1].title, 'Thumbnail Layouts #2');
  });

  it('recovers valid upload image via fallbackImageUrls and rejects 1x1 tracking pixels', async () => {
    const dnsMod = await import('node:dns');
    const sharpMod: any = await import('sharp').then((m: any) => m.default || m);
    const { fetchUploadImageBuffer } = await import('./thumbnailUploadService');

    const pixel1x1 = await sharpMod({
      create: { width: 1, height: 1, channels: 3, background: { r: 0, g: 0, b: 0 } },
    })
      .png()
      .toBuffer();

    const realImage = await sharpMod({
      create: { width: 32, height: 18, channels: 3, background: { r: 20, g: 120, b: 220 } },
    })
      .jpeg()
      .toBuffer();

    const origLookup = dnsMod.promises.lookup;
    const origFetch = globalThis.fetch;
    (dnsMod.promises as any).lookup = async () => [{ address: '151.101.1.1', family: 4 }];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/originals/')) {
        return new Response(new Uint8Array(pixel1x1), {
          status: 200,
          headers: { 'Content-Type': 'image/png' },
        });
      }
      if (url.includes('/736x/')) {
        return new Response(new Uint8Array(realImage), {
          status: 200,
          headers: { 'Content-Type': 'image/jpeg' },
        });
      }
      return new Response('Not found', { status: 404 });
    }) as typeof fetch;

    try {
      const resultBuffer = await fetchUploadImageBuffer(
        'https://i.pinimg.com/originals/aa/bb/cc/sample.png',
        undefined,
        5 * 1024 * 1024,
        ['https://i.pinimg.com/736x/aa/bb/cc/sample.jpg']
      );
      assert.notEqual(resultBuffer, null);
      const meta = await sharpMod(resultBuffer!).metadata();
      assert.equal(meta.width, 32);
      assert.equal(meta.height, 18);
    } finally {
      (dnsMod.promises as any).lookup = origLookup;
      globalThis.fetch = origFetch;
    }
  });

  it('normalizes and clamps long Pinterest metadata in uploadItemSchema instead of failing 400', async () => {
    const { uploadItemSchema } = await import('./thumbnailUploadService');
    const parsed = uploadItemSchema.parse({
      id: 'pin-998877',
      imageUrl: 'https://i.pinimg.com/564x/aa/bb/cc/example.jpg',
      sourceUrl: 'https://www.pinterest.com/pin/998877/',
      title: `  ${'A'.repeat(420)}  `,
      creator: `  ${'CreatorName'.repeat(20)}  `,
      niche: 'LongNicheCategoryValueThatShouldBeTrimmedSafelyBeforeSavingToDb',
      tags: ['YouTube', 'B'.repeat(90)],
    });

    assert.equal(parsed.title.length, 180);
    assert.equal(parsed.creator?.length, 100);
    assert.equal(parsed.niche?.length, 60);
    assert.equal(parsed.tags?.[1].length, 60);
  });
});
