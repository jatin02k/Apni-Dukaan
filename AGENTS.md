<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Kirana Agent

Build an online, voice-first shop management PWA for small Indian kirana stores. A shopkeeper must be able to record a transaction manually even when AI, camera or microphone access fails.

## Before making changes

1. Read [Product](docs/PRODUCT.md) for user flows, acceptance criteria and open decisions.
2. Read [Architecture](docs/ARCHITECTURE.md) for module boundaries, data contracts and invariants.
3. Find the relevant phase and exit checks in [Implementation](docs/IMPLEMENTATION.md). Check the working tree and installed packages before assuming a phase is complete.
4. Keep both managed Next.js blocks above intact. Consult the installed App Router guides for the area you touch, including caching and data security.

The documents describe a target system. Treat provisional defaults as assumptions. Surface consequential conflicts before encoding them in migrations. Update the relevant documents alongside changes to behavior, invariants or phase dependencies.

## Engineering rules

- Keep one modular Next.js App Router application. Use strict TypeScript, Tailwind CSS, shadcn/ui with the existing Base UI primitives, Supabase PostgreSQL/Auth/Storage, Gemini through the Vercel AI SDK, Zod, Vitest and Playwright. Add dependencies as their phases require.
- Keep routes and components thin. Put business rules in domain modules and privileged access in server-only modules. Validate external input with Zod and enforce integrity again in PostgreSQL.
- Authenticate and authorize every protected read and write. Derive shop access from verified identity and membership. Enforce tenant boundaries in database policies, foreign keys and private Storage. Never expose secrets or share cached shop data across users.
- Post each transaction through one atomic, idempotent database command. Include all ledger effects and the activity event. Never split a posting across independent API calls.
- Use integer paise and exact quantities. Record stock changes as signed movements and customer debt as signed ledger entries. Correct posted history with linked reversals. Never rewrite balances or delete posted entries to fix mistakes.
- AI produces editable proposals only. Give the model no write tools or database credentials. Keep unknown values unresolved, require explicit human review and confirmation, then use the same validated command as manual entry.
- Keep audio, bill contents, customer details, credentials and signed URLs out of logs. Use synthetic fixtures for tests.

## Product boundaries

- Use compact mobile layouts, a warm off-white canvas, deep forest green, muted sage and restrained typography. Keep Voice centered in the bottom navigation. Provide accessible labels and touch targets.
- Avoid gradients, glass effects, excessive cards and generic AI dashboards.
- Exclude offline storage and sync, translated UI, payment processing, hardware scanners and customer accounts. Avoid additional services without a demonstrated requirement.

## Verification

- Use npm and the committed lockfile. Current scripts are `npm run dev`, `npm run lint`, `npm run build` and `npm run start`. Check `package.json` before using future test scripts.
- For behavior changes, add focused Vitest tests and Playwright coverage of affected journeys. Exercise database constraints, access policies, retries, rollback and concurrency against a disposable database.
- Use versioned migrations for schema, permissions and policy changes. Test fresh setup and upgrade from the previous schema. Never reset live data or edit an applied migration.
- Run checks appropriate to the change. Report what ran, what remains unverified and any unresolved decisions. For documentation-only work, verify links, consistency and scope of the diff.
