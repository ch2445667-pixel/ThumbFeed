# Environment

Last verified: 2026-12-13 (`Verified from source code`)

Never commit real values. Use placeholders only. The `.gitignore` excludes `.env`, `.env*`, `*.env`, `data/r2-config.json`, and `.vercel`.

## Variables

| Name | Scope | Required | Purpose | If missing |
| --- | --- | --- | --- | --- |
| `R2_ACCOUNT_ID` | Server | For R2 | Cloudflare account id | R2 off; admin can save config in the UI |
| `R2_ACCESS_KEY_ID` | Server | For R2 | R2 access key | R2 off |
| `R2_SECRET_ACCESS_KEY` | Server | For R2 | R2 secret | R2 off |
| `R2_BUCKET_NAME` | Server | For R2 | Bucket name | R2 off |
| `R2_PUBLIC_URL` | Server | No | Public base URL for images. Empty means serve through `/api/media` | Images proxied by the app |
| `MCP_SIGNING_SECRET` | Server | Recommended | HMAC secret for MCP media tokens and fallback OAuth signing | A random process secret is generated at start; tokens break on restart |
| `MCP_OAUTH_PRIVATE_JWK` | Server | No | RS256 private key for OAuth tokens | Falls back to HMAC signing mode |
| `PINTEREST_APP_ID` | Server | For Pinterest OAuth | Pinterest app id | OAuth connect fails; token paste may still work |
| `PINTEREST_APP_SECRET` | Server | For Pinterest OAuth | Pinterest app secret | Same |
| `PINTEREST_REDIRECT_URI` | Server | For Pinterest OAuth | Callback URL registered with Pinterest | Built from request host |
| `PINTEREST_TOKEN_SECRET` | Server | Recommended | Secret used with the local encryption key | Local key file is used |
| `PORT` | Server | No | Port for `server.js` and diagnostics links | `3000` |
| `HOSTNAME` | Server | No | Bind address set by `server.js` | `0.0.0.0` |
| `K_SERVICE` | Server | No | Set by Google Cloud Run. Used by `serverAuth.ts` to trust proxy headers | Proxy headers not trusted |
| `NODE_ENV` | Server | No | Standard Node flag. `build` sets `production` | Default |

`Verified from source code` for each name. R2 config can also come from `data/r2-config.json`, written by the admin connect route. Env values take priority.

## Example (placeholders only)

```bash
R2_ACCOUNT_ID=your_account_id
R2_ACCESS_KEY_ID=your_access_key
R2_SECRET_ACCESS_KEY=your_secret_key
R2_BUCKET_NAME=thumbfeed-media
R2_PUBLIC_URL=https://media.example.com
MCP_SIGNING_SECRET=change_me_to_a_long_random_string
MCP_OAUTH_PRIVATE_JWK={"kty":"RSA",...}
PINTEREST_APP_ID=your_app_id
PINTEREST_APP_SECRET=your_app_secret
PINTEREST_REDIRECT_URI=https://example.com/api/pinterest/oauth/callback
PINTEREST_TOKEN_SECRET=change_me
PORT=3000
```

## Frontend variables

No `NEXT_PUBLIC_` variable was found. The Firebase client config is a committed JSON file (`firebase-applet-config.json`), which is public by design. Do not put secrets in that file.

## Local development

For local work you can run without R2 or Pinterest. The gallery uses files and remote image URLs. MCP and auth need the Firebase project config that already exists in the repo.

## Unverified

- The exact production values and which variables are set on the host.
- Whether the host trusts `X-Forwarded-For`. `serverAuth.ts` only trusts it when `K_SERVICE` or a similar flag is present (`Requires investigation`).
