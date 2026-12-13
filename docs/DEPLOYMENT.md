# Deployment

Last verified: 2026-12-13 (`Verified from configuration` and Git history)

No deployment URL, CI file, or hosting config is recorded in the repository. Everything about the live host is `Unverified`.

## What the repo does define

| Item | Detail |
| --- | --- |
| Output mode | `output: 'standalone'` in `next.config.mjs` |
| Dev and build cache dirs | `.next-dev` in dev, `.next` in production |
| Start command | `npm start` -> `node server.js` |
| Start behavior | Sets `HOSTNAME=0.0.0.0`, reads `PORT` (default 3000), runs `.next/standalone/server.js` when it exists, else `npx next start` |
| Build command | `npm run build` -> `NODE_ENV=production next build` |
| Container hints | `.dockerignore`, `.gcloudignore`, and `K_SERVICE` handling in `serverAuth.ts` suggest Docker and Google Cloud Run |
| Static assets | `public/` |
| Writable data | `data/` must persist |

Verified: the commands and config exist. Unverified: the host, domain, CDN, and whether a container image is used.

## Build steps

```bash
npm install
npm run build
npm start
```

Migrations: none. No database migration step exists.

## Requirements on the host

1. Node.js 20 or newer.
2. A writable, persistent `data/` folder. Do not use an ephemeral container filesystem for this store if data must survive.
3. Environment variables from [ENVIRONMENT.md](ENVIRONMENT.md) for R2, MCP, and Pinterest.
4. A single instance, or shared storage. Two instances with local files can overwrite each other (KI-01).
5. Outbound HTTPS to Firebase, Google certs, Cloudflare R2, Pinterest, YouTube, and `i.ytimg.com`.

## Reverse proxy notes

- The app needs the real `Host` so it can build allowed origins. `getAllowedOrigins` uses the request host plus a hard-coded default list.
- Forward `Authorization` and `Content-Type` unchanged.
- Forward `Origin`; the CSRF check rejects cross-site requests.
- If the proxy adds `X-Forwarded-For`, confirm `serverAuth.ts` trusts it on this host.

## Health and rollback

No health endpoint exists. `/` and `/api/gallery` are the quickest checks.

Rollback procedure is `Unverified`. With Git-based hosting, redeploy the previous commit. With a container, redeploy the previous image. Note that `data/` changes are not part of a code rollback.

## Common issues

| Symptom | Likely cause | Check |
| --- | --- | --- |
| Uploads fail | R2 not configured or bad bucket name | `/api/r2/status`, then reconnect |
| Images 404 | Media key allowlist or R2 object missing | `/api/media/<key>`, R2 bucket |
| Sign-in works but API says 401 | Wrong Firebase project or token audience | `firebase-applet-config.json`, `serverAuth.ts` logs |
| Admin actions 403 | Email not on the allowlist | `authContext.tsx`, `serverAuth.ts` |
| Data resets after deploy | `data/` not persistent | Host volume settings |
| MCP tokens break after restart | No `MCP_SIGNING_SECRET` | Set it |
| Build fails on `next` version | Lockfile drift | See [DEPENDENCIES.md](DEPENDENCIES.md) |

## Not done here

This documentation task did not deploy, build, or connect to any host. Ask the user for the real host before you change deployment settings.
