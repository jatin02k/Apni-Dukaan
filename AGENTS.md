<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# Apni Dukaan

Build a simple online, mobile-first shop management PWA for Indian wholesale and kirana shops. Help an absent owner compare stock, recorded sales and collections and see who recorded each entry. Preserve a manual path for every shop operation. Discrepancies warrant investigation. Software alone cannot detect unrecorded physical sales or establish theft.

## Delivery order

- Phase 5A verifies individual accounts, access, audit history and owner reversals. Phase 5B restricts employees and enforces selling prices. Keep the live owner and employee walkthrough as a rollout check.
- Phase 6A covers wholesale inventory and the manual sales counter. Target a ten-second ordinary sale. Obtain approval before deploying migrations or starting 6B. Phase 6B distinguishes recorded cash, reported UPI and udhar. Phase 6C adds physical observations, daily cash handover, owner UPI checks and the owner overview.
- Phase 7 verifies end-to-end workflows and deployment. Preserve voice through Phases 5–7. Phase 8 adds the universal voice and text agent using the same authorization and commands. Phase 9 evaluates and improves accuracy. Defer images indefinitely.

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
- Check the active owner or employee membership for every request and database command. Reserve financial summaries, team management, full shop history and reversals for owners. Employees use individual verified accounts. Never accept identity, role or invitation email proof from client metadata.
- Employees may sell at listed prices, add customers without opening debt and record repayments. Only owners manage products, prices, opening balances, purchases, expenses and stock corrections. Require the listed price and a reason for every owner-only price override. Apply these rules equally to voice and manual entry.
- Treat a bag as one whole pack. Store its size as a label and keep loose goods on their own product ledger. Lock size after the first movement. Keep purchase prices owner-only and preserve actual bill prices. The manual counter reviews inline and posts only on explicit confirmation. Keep voice review separate.
- In Phase 6B and 6C, prefer UPI directly to the owner. Manual comparison against the owner's bank or UPI app is sufficient. Compare daily cash handovers with cash from sales and repayments. Subtract documented cash outflows only when paid from those collections. An employee stock count is an observation and never changes inventory.
- Audit each successful mutation in the same transaction. Preserve actor identity, entry source, timestamp, details and prior values. Revocation keeps historical references. Require a reason for every linked reversal.
- Post each transaction through one atomic, idempotent database command. Include all ledger effects and the activity event. Never split a posting across independent API calls.
- Use integer paise and exact quantities. Record stock changes as signed movements and customer debt as signed ledger entries. Correct posted history with linked reversals. Never rewrite balances or delete posted entries to fix mistakes.
- AI produces editable proposals only. Give the model no write tools or database credentials. Keep unknown values unresolved, require explicit human review and confirmation, then use the same validated command as manual entry.
- Keep audio, bill contents, customer details, credentials and signed URLs out of logs. Use synthetic fixtures for tests.

## Product boundaries

- Use compact mobile layouts, a warm off-white canvas, deep forest green, muted sage and restrained typography. Keep Voice centered in the bottom navigation. Provide accessible labels and touch targets.
- Avoid gradients, glass effects, excessive cards and generic AI dashboards.
- Exclude offline storage and sync, translated UI, payment processing, barcode scanning, customer accounts, GST accounting, advanced analytics and payment gateways. Avoid additional services without a demonstrated requirement.

## Verification

- Use npm and the committed lockfile. Run `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Use `npm run test:db` for disposable PostgreSQL or `npm run test:workflows` after building to include browser checks.
- For behavior changes, add focused Vitest tests and Playwright coverage of affected journeys. Exercise database constraints, access policies, retries, rollback and concurrency against a disposable database.
- Use versioned migrations for schema, permissions and policy changes. Test fresh setup and upgrade from the previous schema. Obtain approval before any remote database change. Never reset live data or edit an applied migration.
- Run checks appropriate to the change. Report what ran, what remains unverified and any unresolved decisions. For documentation-only work, verify links, consistency and scope of the diff.
