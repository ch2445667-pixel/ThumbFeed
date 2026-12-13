# Authentication and authorization

Last verified: 2026-12-13 (`Verified from source code`)

Do not write admin email addresses, tokens, or cookies in this file.

## Providers

- End users and admins: Google sign-in through Firebase Authentication (popup). Config in `firebase-applet-config.json` (public client config) and `src/lib/firebase.ts`.
- MCP clients: OAuth 2.1 with PKCE, or an API key. See [features/MCP_SERVER.md](features/MCP_SERVER.md).

## Client flow

1. User clicks "Sign in with Google" in `AppSidebar`.
2. `signInWithGoogle()` in `src/lib/firebase.ts` calls `signInWithPopup` with the Google provider.
3. `onAuthStateChanged` in `src/lib/authContext.tsx` sets `user`.
4. `isAdmin` is computed from the user email against `ADMIN_EMAILS` in `authContext.tsx`. It also requires a verified email.
5. Components request a token with `getIdToken()` and send it as a Bearer token.

State exposed by `useAuth()`: `user`, `isAdmin`, `loading`, `signingIn`, `signIn`, `signOut`, `getIdToken`, `error`, `clearError`.

## Server flow

`src/lib/serverAuth.ts`:

- `extractBearerToken(req)` reads the `Authorization` header.
- `verifyFirebaseIdToken(idToken)` fetches Google public certs (cached by `Cache-Control` max-age, default 300 s), verifies the RS256 signature with `jose`, and checks `aud`, `iss`, `sub`, `exp`, `iat`, `auth_time`, and `email_verified`.
- `requireUser(req)` returns the verified user or a 401 response.
- `requireAdmin(req)` also checks the email allowlist (`isAdminEmail`). Admin is an email allowlist, not a Firestore field.

Token rules enforced: correct project audience, correct issuer, valid Firebase uid, not expired, issued time not in the future, `email_verified` must be true.

## CSRF and origin checks

`verifyCsrfAndJson`:

- Rejects `Sec-Fetch-Site: cross-site`.
- Checks the `Origin` header against `getAllowedOrigins`. The allowed set is a hard-coded default list plus the origin built from the request host and protocol.
- Optionally requires `Content-Type: application/json`.

## Protected routes

| Group | Rule |
| --- | --- |
| `/api/gallery`, `/api/gallery/facets`, `/api/categories` GET, `/api/media` | Public |
| `/api/boards*`, `/api/profile*`, `/api/pinterest/*` (except callback and media), `/api/mcp-settings/*` | Signed-in user |
| `/api/thumbnails/*`, `/api/r2/*`, `/api/youtube/*`, `/api/categories` POST, `/api/pinterest/config` write, `/api/pinterest/extract` | Admin |
| `/api/oauth/*` | Public OAuth endpoints with client checks |
| `/api/mcp` | API key, OAuth token, or public read-only when allowed |
| `/admin` page | Admin (client gate) plus every action is checked on the server |
| `/oauth/authorize` page | Signed-in user for the approve step |

## UI gating

The UI hides admin controls for non-admins (`isAdmin && ...`). This is only cosmetic. Server checks are the real gate. Never rely on the UI alone.

## Sessions

- Firebase SDK keeps the session in the browser and refreshes the ID token.
- Server routes are stateless. Each request carries a token.
- MCP access tokens live 1 hour; refresh tokens 30 days; auth codes 5 minutes.

## Account management

- Edit display name and photo in Settings, Account tab. Saved through `POST /api/profile`.
- Sign out clears the Firebase session.
- Delete account (`deleteCurrentUserAccount` in `src/lib/firebase.ts`): confirms with a Google reauthentication popup when needed, deletes server profile and boards (local and R2), deletes the Firestore user document and that user's `collections`, deletes the Firebase user, and clears local browser data. Gallery thumbnails are not deleted.

## Password reset

Not applicable. Auth is Google only. There is no email and password login.

## Known limitations

- Admin rights come from a hard-coded allowlist. Adding an admin means a code change and deploy.
- No roles beyond user and admin.
- No server-side session revocation for Firebase tokens beyond their short lifetime.
- Firestore rules duplicate the admin allowlist. Keep both in sync when the allowlist changes. See [DECISIONS.md](DECISIONS.md) D-03.
- The live state of Firestore rules and the Firebase project settings is `Unverified` from this repo.
