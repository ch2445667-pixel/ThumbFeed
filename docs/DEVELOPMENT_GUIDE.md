# Development guide

Last verified: 2026-12-13 (`Verified from source code`)

## Setup

```bash
git clone <repo>
cd ThumbFeed
npm install
npm run dev
```

Open `http://localhost:3000`. Node 20 or newer. The app needs no local database. `data/` files are created on first write. R2 and Pinterest are optional for basic work.

Known setup risk: `package-lock.json` does not match `package.json`. If install or build fails, see [DEPENDENCIES.md](DEPENDENCIES.md).

## Commands

| Command | Use |
| --- | --- |
| `npm run dev` | Dev server on 0.0.0.0:3000 |
| `npm run build` | Production build |
| `npm start` | Run the standalone build |
| `npm run lint` | ESLint through Next |
| `npm run docs:check` | Validate documentation links and file references |

## Conventions

- TypeScript strict. No `any` unless the surrounding file already uses it.
- App Router only. Put pages in `src/app/<route>/page.tsx`.
- Imports use the `@/` alias for `src/`.
- Server code belongs in `src/lib/*Service.ts` or `*Store.ts`. Route handlers stay thin.
- Client hooks start with `use` and live in `src/lib`.
- Components are PascalCase files in `src/components`. Complex areas get a folder (`pinterest/`).
- CSS: Tailwind classes plus semantic tokens. No new hex values.
- Comments explain why, not what. Keep the existing comment style.

## API handler pattern

```ts
export async function POST(req: NextRequest) {
  try {
    const csrfError = verifyCsrfAndJson(req);
    if (csrfError) return csrfError;
    const auth = await requireAdmin(req);
    if ('errorResponse' in auth) return auth.errorResponse;
    const rl = await checkRateLimit({ key: `x:${auth.user.uid}`, limit: 60, windowMs: 60_000 });
    if (!rl.allowed) return rateLimitResponse(rl.retryAfterSeconds);
    const parsed = schema.safeParse(await req.json());
    if (!parsed.success) return NextResponse.json({ error: '...' }, { status: 400 });
    // service call
    return NextResponse.json({ success: true });
  } catch (err) {
    return safeErrorResponse(err, 'Failed to ...');
  }
}
```

Follow the order used by nearby routes. Add a rate limit to every new route.

## How to add a feature

1. Read [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) and the closest feature doc.
2. Decide where the logic lives. Data logic goes to a service, not the component.
3. Add or extend types in `src/lib/types.ts`.
4. Add the API route if needed. Validate with zod, check auth, add a rate limit.
5. Build the UI from existing components and tokens.
6. Test signed-out, signed-in, and admin states.
7. Update FEATURES, CODEBASE_MAP, API_REFERENCE, and FEATURE_DEPENDENCIES.
8. Add a CHANGELOG entry and update CURRENT_STATUS.

## How to add a setting

1. Add the field to the settings type and to its default object (`appearance.ts`, `mcpStore.ts`, or `pinterestTypes.ts`).
2. Clamp or validate old values when reading. Never let a bad stored value crash the app.
3. Expose it in the matching panel (`AppearanceSettingsPanel`, `McpSettingsPanel`, `PinterestSettingsPanel`).
4. If it is global, add it to the `PATCH /api/mcp-settings` schema.
5. Add a row to [SETTINGS.md](SETTINGS.md) with key, default, range, storage, and scope.

## How to add a page

1. Create `src/app/<name>/page.tsx`.
2. Use the root layout. Add metadata if the page is public.
3. Add the link in `AppSidebar` if users must reach it.
4. Update [PAGES_AND_NAVIGATION.md](PAGES_AND_NAVIGATION.md).

## How to change the database (file store)

1. Find the service that owns the file (`galleryService`, `boardsService`, `mcpStore`, ...).
2. Keep backward compatibility: handle records without the new field.
3. Keep the temp file plus rename write pattern.
4. Update the R2 mirror keys if the file is mirrored.
5. Update [DATABASE.md](DATABASE.md) and the affected feature doc.

## How to add an integration

1. Put requests in `src/lib/<name>Client.ts` or a service. Never call a third-party API from a component.
2. Keep secrets server-side. Add env names to [ENVIRONMENT.md](ENVIRONMENT.md).
3. Route user-supplied URLs through `ssrfFetch.ts` or `urlSafety.ts`.
4. Define the failure behavior. The main gallery must keep working when the integration is down.
5. Document it in [INTEGRATIONS.md](INTEGRATIONS.md) and its feature doc.

## How to keep the design consistent

- Read [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) before any visual change.
- Reuse tokens and the radius scale.
- Check hover, focus, disabled, empty, and mobile states.
- Do not add a second font, a new icon style, or a new animation pattern.

## Common mistakes to avoid

- Trusting the UI as a security check. Always check the role on the server.
- Renaming a `localStorage` key without a migration. This wipes user preferences.
- Editing `data/thumbnails.json` by hand in production.
- Committing a real `data/r2-config.json` or an env file.
- Changing a shared component's props without updating callers.
- Adding a dependency that is already covered by React Query, zod, or sharp.
- Reading the whole `docs/` folder for a small task. Use the task table.

## Updating the documentation

Follow the checklist in [AGENTS.md](../AGENTS.md). Run `npm run docs:check` before you finish.
