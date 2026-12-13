# Dependencies

Last verified: 2026-12-13 (`Verified from source code` and `package-lock.json`)

The declared versions are in `package.json`. The installed versions are what `package-lock.json` records. They do not match for several packages. See the warning below.

## Runtime dependencies

| Package | Declared | In lockfile | Purpose | Used by |
| --- | --- | --- | --- | --- |
| `next` | `15.5.29` | `14.2.5` | Framework | Whole app |
| `react`, `react-dom` | `^18.3.1` | `18.3.1` | UI | Whole app |
| `firebase` | `13.3.0` | `12.18.0` | Auth and Firestore | `src/lib/firebase.ts`, `firestore.ts`, `storage.ts` |
| `@tanstack/react-query` | `^5.104.1` | `5.107.1` | Server cache | `QueryProvider.tsx`, hooks |
| `@aws-sdk/client-s3` | `^3.1166.0` | `3.1169.0` | R2 access | `src/lib/r2.ts`, upload script |
| `sharp` | `^0.35.3` | `0.35.3` | Image processing | `thumbnailUploadService.ts`, media route |
| `zod` | `^4.6.7` | not in lock | Request validation | Every API route |
| `jose` | `^6.2.19` | not in lock | JWT sign and verify | `serverAuth.ts`, `mcpOAuthTokens.ts` |
| `@modelcontextprotocol/sdk` | `^1.32.2` | not in lock | MCP server | `mcpServer.ts`, `api/mcp` |
| `@modelcontextprotocol/ext-apps` | `^1.7.5` | not in lock | MCP app widgets | `mcpGalleryWidget.ts` |
| `framer-motion` | `^11.3.17` | `11.3.17` | Animation | Components |
| `motion` | `^13.1.1` | `13.1.1` | Animation | Components |
| `lucide-react` | `^0.417.0` | `0.417.0` | Icons | Components |
| `clsx` | `^2.1.1` | `2.1.1` | Class helper | `cn.ts` |
| `tailwind-merge` | `^2.4.0` | `2.6.1` | Class merge | `cn.ts` |

## Development dependencies

| Package | Declared | In lockfile | Purpose |
| --- | --- | --- | --- |
| `typescript` | `^5` | `5.9.3` | Types |
| `tailwindcss` | `^3.4.1` | `3.4.19` | Styles |
| `postcss` | `^8` | `8.5.26` | CSS pipeline |
| `autoprefixer` | `^10.0.1` | `10.5.4` | CSS prefixes |
| `eslint` | `^8.57.0` | `8.57.1` | Lint |
| `eslint-config-next` | `15.5.29` | `14.2.5` | Next lint rules |
| `@types/node`, `@types/react`, `@types/react-dom` | `^20`, `^18`, `^18` | `20.19.43`, `18.3.31`, `18.3.7` | Types |

## Lockfile warning

`package-lock.json` and `package.json` disagree. `next` is declared at `15.5.29` but the lock records `14.2.5`. `firebase` is declared as `13.3.0`, locked at `12.18.0`. `zod`, `jose`, and both MCP packages are declared but absent from the lock. A `bun.lock` also exists.

Consequences:

- `npm ci` will fail or install different versions than `npm install`.
- The app may behave differently from what `package.json` suggests.
- The code uses APIs that may not exist in the locked versions.

Action for a future agent: run `npm install`, confirm the resolved versions, then run `npm run build`. Do not upgrade packages without a request. Record the result in [KNOWN_ISSUES.md](KNOWN_ISSUES.md).

## Peer and version constraints

- Node.js `>=20` (`engines`).
- Next 15 requires React 18 or 19. The repo uses React 18.
- Tailwind 3 config format. Do not mix in Tailwind 4 syntax.
- `sharp` needs a native binary for the host platform.

## Removed dependencies (history)

Supabase and `@google/genai` were used before the rebrand and are no longer in `package.json`. See [REMOVED_FEATURES.md](REMOVED_FEATURES.md).

## Adding a package

Only when the task needs it. Check that a current dependency cannot do the job. Pin a compatible version and run the build. Update this file.
