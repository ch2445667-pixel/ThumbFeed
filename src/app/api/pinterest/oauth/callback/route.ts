import { NextRequest, NextResponse } from 'next/server';
import {
  consumePinterestOAuthState,
  getPinterestUserRecord,
  savePinterestUserRecord,
} from '@/lib/pinterestStore';
import {
  exchangePinterestCodeForTokens,
  fetchPinterestUserAccount,
  PinterestApiError,
} from '@/lib/pinterestClient';
import { getRequestOrigin } from '@/lib/pinterestRequest';

export const dynamic = 'force-dynamic';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderCallbackHtml(params: {
  ok: boolean;
  title: string;
  message: string;
  username?: string;
  code?: string;
  targetOrigin: string;
}): NextResponse {
  const payload = {
    type: 'thumbfeed_pinterest_oauth',
    ok: params.ok,
    username: params.username || null,
    error: params.ok ? null : params.message,
    code: params.code || null,
  };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOriginJson = JSON.stringify(params.targetOrigin).replace(/</g, '\\u003c');
  const returnHref = params.ok ? '/?section=pinterest&connected=1' : '/?section=pinterest';

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>ThumbFeed — Pinterest Authorization</title>
  <style>
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      background: #07080c;
      color: #f5f5f7;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      padding: 20px;
    }
    .card {
      max-width: 400px;
      width: 100%;
      border-radius: 18px;
      padding: 24px;
      background: rgba(16, 17, 24, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      text-align: center;
    }
    h1 { font-size: 16px; margin: 0 0 8px; font-weight: 600; }
    p { font-size: 13px; color: rgba(255,255,255,0.68); line-height: 1.5; margin: 0 0 18px; }
    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 42px;
      height: 42px;
      border-radius: 12px;
      margin-bottom: 14px;
      background: ${params.ok ? 'rgba(16, 185, 129, 0.16)' : 'rgba(239, 68, 68, 0.16)'};
      color: ${params.ok ? '#34d399' : '#f87171'};
      font-size: 18px;
      font-weight: 700;
    }
    a.btn {
      display: inline-block;
      padding: 9px 16px;
      border-radius: 10px;
      background: #ffffff;
      color: #090a0d;
      font-size: 12.5px;
      font-weight: 600;
      text-decoration: none;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">${params.ok ? '✓' : '!'}</div>
    <h1>${escapeHtml(params.title)}</h1>
    <p>${escapeHtml(params.message)}</p>
    <a class="btn" href="${escapeHtml(returnHref)}">Return to ThumbFeed</a>
  </div>
  <script>
    (function () {
      var payload = ${safeJson};
      var targetOrigin = ${safeOriginJson};
      try {
        if (window.opener && !window.opener.closed) {
          window.opener.postMessage(payload, targetOrigin || '*');
          setTimeout(function () { window.close(); }, 350);
          return;
        }
      } catch (e) {}
      setTimeout(function () {
        window.location.replace(${JSON.stringify(returnHref).replace(/</g, '\\u003c')});
      }, 1200);
    })();
  </script>
</body>
</html>`;

  return new NextResponse(html, {
    status: params.ok ? 200 : 400,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams;
  const oauthError = sp.get('error');
  const oauthErrorDesc = sp.get('error_description');
  const code = sp.get('code');
  const rawState = sp.get('state');
  const fallbackOrigin = getRequestOrigin(req);

  const stateRecord = await consumePinterestOAuthState(rawState);
  const targetOrigin = stateRecord?.origin || fallbackOrigin;

  if (oauthError) {
    const isDenied = oauthError === 'access_denied';
    return renderCallbackHtml({
      ok: false,
      title: isDenied ? 'Pinterest Connection Cancelled' : 'Pinterest Authorization Error',
      message: isDenied
        ? 'You denied access to Pinterest. You can reconnect at any time from ThumbFeed.'
        : oauthErrorDesc || `Pinterest returned an error (${oauthError}).`,
      code: isDenied ? 'oauth_denied' : 'unknown_error',
      targetOrigin,
    });
  }

  if (!stateRecord) {
    return renderCallbackHtml({
      ok: false,
      title: 'Authorization Session Expired',
      message: 'The OAuth security check failed or expired. Please click Connect Pinterest again.',
      code: 'oauth_state_invalid',
      targetOrigin,
    });
  }

  if (!code) {
    return renderCallbackHtml({
      ok: false,
      title: 'Missing Authorization Code',
      message: 'Pinterest did not return an authorization code. Please try connecting again.',
      code: 'unknown_error',
      targetOrigin,
    });
  }

  try {
    const token = await exchangePinterestCodeForTokens({
      code,
      redirectUri: stateRecord.redirectUri,
    });

    try {
      const profile = await fetchPinterestUserAccount(token.accessToken);
      token.accountUsername = profile.username;
      token.accountName = profile.name;
      token.accountProfileImage = profile.profileImage;
      token.accountType = profile.accountType;
    } catch {
      // Non-fatal if user_accounts:read isn't returned immediately; boards/pins scopes still work
    }

    const existing = await getPinterestUserRecord(stateRecord.uid, true);
    await savePinterestUserRecord({
      ...existing,
      token,
      preferences: {
        ...existing.preferences,
        syncStatus: 'idle',
        lastSyncError: null,
      },
    });

    return renderCallbackHtml({
      ok: true,
      title: 'Pinterest Connected',
      message: token.accountUsername
        ? `Connected as @${token.accountUsername}. Returning to ThumbFeed...`
        : 'Your Pinterest account is connected. Returning to ThumbFeed...',
      username: token.accountUsername,
      targetOrigin,
    });
  } catch (err) {
    const apiErr = err instanceof PinterestApiError ? err : null;
    return renderCallbackHtml({
      ok: false,
      title: 'Could Not Complete Pinterest Sign-In',
      message:
        apiErr?.message ||
        'Token exchange with Pinterest failed. Verify your App ID, App Secret, and Redirect URI.',
      code: apiErr?.code || 'unknown_error',
      targetOrigin,
    });
  }
}
