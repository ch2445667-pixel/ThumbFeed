# AGENTS.md - rules for AI coding agents

This file is the permanent instruction set for every AI agent or model that works on ThumbFeed. Read it before you touch code.

## Read order

1. Read [`PROJECT_BRAIN.md`](PROJECT_BRAIN.md). It gives the mental model of the app.
2. Read [`docs/CURRENT_STATUS.md`](docs/CURRENT_STATUS.md) for the latest state of the work.
3. Find the documentation for your task in the task table inside `PROJECT_BRAIN.md`.
4. Open only the source files that the documentation points to. Do not scan the whole codebase when the docs are enough.
5. Check [`docs/DECISIONS.md`](docs/DECISIONS.md) and [`docs/KNOWN_ISSUES.md`](docs/KNOWN_ISSUES.md) before you change behavior.

## Rules for changes

- Inspect the real source before you edit it. The code is the authority. When a doc and the code disagree, fix the doc.
- Respect the current architecture: Next.js App Router, `src/app/api/**` route handlers, `src/lib/**` services, client state in hooks and React Query. Do not add a new framework or a new database.
- Keep the existing features. Do not remove or disable a feature unless the user asks for it.
- Make the smallest change that solves the task. Do not refactor unrelated code, rename files, or reformat whole files.
- Check what depends on a file before you change it. Use [`docs/FEATURE_DEPENDENCIES.md`](docs/FEATURE_DEPENDENCIES.md) and [`docs/CODEBASE_MAP.md`](docs/CODEBASE_MAP.md).
- Do not install a package unless the task needs it. Prefer code that is already in the repo.
- Do not write secrets, tokens, admin emails, or real user data into any file.
- Do not claim a feature works unless you built it or tested it. Say what you did not check.

## Before you make a change

1. Read `PROJECT_BRAIN.md`.
2. Read the documentation files for the task.
3. Read the relevant source files.
4. Understand the current behavior. Do not guess.
5. List the features and files that the change can affect.
6. Check previous decisions and open issues.
7. Confirm the change does not conflict with existing behavior.

## After you make a change

1. Review the diff (`git diff`).
2. Find every documentation file that the change affects.
3. Update the docs to match the new code. Paths, names, numbers, and behavior.
4. Update `docs/FEATURES.md` when behavior changes.
5. Update `docs/SETTINGS.md` when a setting, default, range, or storage key changes.
6. Update `docs/DATABASE.md` when a file store, Firestore rule, or R2 key changes.
7. Update `docs/API_REFERENCE.md` when a route, method, parameter, or response changes.
8. Update `docs/INTEGRATIONS.md` and `docs/ENVIRONMENT.md` when an external service or env var changes.
9. Update `docs/DESIGN_SYSTEM.md` and `docs/COMPONENTS.md` when the UI rules or shared components change.
10. Add an entry to `CHANGELOG.md` for a meaningful change. Skip it for typos and comments.
11. Update `docs/CURRENT_STATUS.md` with what is done, what is in progress, and what is next.
12. Record a new architectural or product decision in `docs/DECISIONS.md`.
13. Record a removed feature in `docs/REMOVED_FEATURES.md`.
14. Update the dependency tables in `docs/FEATURE_DEPENDENCIES.md` when connections change.
15. Update `docs/TESTING.md` when test coverage or manual checks change.
16. Remove sentences that are now false. Do not leave them in place.
17. Check that every relative Markdown link still resolves.
18. Run `npm run docs:check`.
19. Put the new date in the `Last verified` line of each file you verified.

Documentation is part of the task. Do not move it to a later task. Do not rewrite the whole documentation set for a small change. Touch only the affected sections.

## Documentation maintenance checklist

Copy this list into your task notes and tick each line:

- [ ] `PROJECT_BRAIN.md` still describes the app correctly
- [ ] Affected `docs/*.md` files updated
- [ ] File paths and symbol names in docs match the code
- [ ] `CHANGELOG.md` has an entry if the change is meaningful
- [ ] `docs/CURRENT_STATUS.md` shows the new state
- [ ] New decision recorded in `docs/DECISIONS.md` (if any)
- [ ] Removed feature recorded in `docs/REMOVED_FEATURES.md` (if any)
- [ ] `docs/KNOWN_ISSUES.md` updated with new bugs or closed bugs
- [ ] `npm run docs:check` passes
- [ ] A build or typecheck passes for code changes

## Verification labels

Use these labels in docs so a reader knows how strong the claim is:

- `Verified from source code`
- `Verified through testing`
- `Verified from configuration`
- `Verified from Git history`
- `Unverified`
- `Requires investigation`

If you cannot verify a claim, write `Unverified` next to it. Never present a guess as a fact.

## If you run out of context

Do not leave half-written docs. Save the files you finished, then add a short "Work in progress" note to `docs/CURRENT_STATUS.md` that says exactly which file and section comes next.
