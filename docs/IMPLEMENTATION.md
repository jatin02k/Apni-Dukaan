# Apni Dukaan implementation roadmap

Use [Product](PRODUCT.md) for journey IDs and acceptance criteria, [Architecture](ARCHITECTURE.md) for data and command contracts, and [AGENTS.md](../AGENTS.md) for repository rules.

## Phase 6A — Wholesale inventory and fast sales (P12)

**The Phase 6A database migration is live on Apni Dukaan production.** The application has been verified locally. Keep 6B and 6C out of this release. Preserve the existing voice proposal and review flow.

### Counter and inventory

- In **Inventory → Add product**, choose Piece, Pack or bag, Loose kg or Loose litre. For a 30 kg rice bag, enter Rice, Pack or bag, size 30 and kg. Enter opening stock and optional purchase price, selling price and low-stock threshold in packs. Create loose Rice separately in kg. A size can be edited before the first movement. Existing pack names remain intact and historical prices are never inferred. Afterwards use a separate product, even if a previously used pack is sold out.
- Expand a product to view its stock, alert, and movement history. Owners can select **Restock** to open a purchase with that product and its configured price. Enter the quantity, check the bill price and confirm. Changing one purchase leaves the catalogue alone. Employees see their own movements and cannot view costs, restock or edit products.
- **Home → New sale** opens a [counter](../src/modules/transactions/sale-counter.tsx) with search, ranked items and inline review. Tap a piece or pack to add one. Enter loose quantities directly. Adjust quantities, remove lines or tap a price as owner to enter a one-off amount with a reason. Choose **Paid in full**, **Partly paid** or **Udhar**. Only unpaid balances require a customer. Check the resulting stock, total and any debt, then **Confirm sale**. The same-key recovery screen remains available after an uncertain response.

### Local verification — 2 January 2027

- Type checking, lint, 51 Vitest tests and the production build passed. The [counter tests](../src/modules/transactions/counter.test.ts) compare displayed and reviewed paise totals, exercise incomplete inputs and reject changed pack sizes, stale pricing and fractional bags.
- `npm run test:db` passed on disposable PostgreSQL 18 with a restricted installer. The [populated upgrade test](../supabase/tests/wholesale_upgrade.sql) verifies that legacy stock, missing settings and retried receipts survive the 5B upgrade. The [wholesale tests](../supabase/tests/wholesale.sql) verify separate stock, size locking after sell-out, purchase price privacy, audit details, staff restrictions, isolation and reversal-aware ranking. Existing tests also cover racing submissions, the last available units and rollback.
- After building, `npm run test:workflows -- --workers=3` passed all 54 Chromium cases across 360×800, 800×1024 and 1366×900. The [manual workflows](../tests/transactions.spec.ts) cover restock, separate bags and loose stock, product history, double taps, basket clearing, credit, lost-response retries and responsive layout. The [employee workflow](../tests/employees.spec.ts) covers restricted actions, list pricing, credit, owner overrides, revocation and reversal. Voice regression tests passed.
- The automated four-tap sale took 180 ms on the phone viewport, 206 ms on tablet and 169 ms on desktop in the final local run. These timings cover Playwright input through dialog dismissal with loopback Auth and API fixtures. The ten-second target still needs a human trial on a real phone and network.

### Hosted database verification — 2 January 2027

- All eight prior versions and 413 preflight catalogue entries matched the local baseline. After approval, Supabase CLI 3.8.0 applied only the [wholesale inventory migration](../supabase/migrations/20270102091950_wholesale_inventory.sql). All nine versions matched in `migration list --remote`. The final `db push --remote --dry-run --skip-vault` returned zero pending migrations, seeds or roles.
- All 419 checked catalogue entries matched the local installation, including RLS on 15 tables, 55 policies, 111 validated constraints, four enabled triggers, function definitions, owners and grants. Authenticated users can read pack sizes directly. The purchase price column is protected and the snapshot helper checks active owner membership before returning costs.
- Read-only checks confirmed unchanged legacy catalogue data, inventory movements, activity and credit ledger entries. The new size and cost fields remained unset for existing products. Purchase and sale quantities matched stock movements, units were consistent, and no negative stock or debt was found. Receipt, reversal and audit checks passed.
- The restricted login was denied direct purchase price, counter helper, audit and membership reads. Nonmember quote, manual and voice submissions were rejected in read-only transactions. Anonymous PostgREST reads were denied. Employee pricing, revocation, cross-shop access and invalid pack submissions passed on disposable PostgreSQL with the same schema. There was no active employee in production.

### Posting connection verification — 2 January 2027

The hosted price lookup failed during the TLS handshake with `SELF_SIGNED_CERT_IN_CHAIN` when the PostgreSQL adapter used the default trust store. The Supabase HTTP reads still worked. The [posting adapter](../src/lib/server/posting.ts) now loads the Supabase CA for its own verified connection. See [deployment requirements](#deployment-requirements). The server distinguishes certificate and price lookup failures from lost posting responses. An unresolved submission keeps the original key even if a later retry cannot connect.

All nine migration versions and 419 checked schema entries matched. A rollback-only test through the restricted hosted connection verified the price lookup, posting, same-key replay and oversell rejection. Read-only checks confirmed unchanged inventory, activity and credit ledgers afterwards. No test receipt was retained. The hosted check covered the database adapter. Browser tests use disposable PostgreSQL and local Auth fixtures.

### Remaining rollout checks

1. Run the matching Phase 6A application against the migrated database. Do not replay migrations or use test seeds in production.
2. Complete the two-account walkthrough below in an approved environment, including employee cost privacy and sale pricing.
3. Time a one-item paid sale on a representative phone and network at the counter. Include human input and acknowledgement. Require separate approval for 6B.

## Phase 5 — Employee access, audit history and authorized pricing

**Both migrations are live. Hosted database checks passed. A two-account Auth walkthrough remains open.** This phase covers P01–P08, P10 and P11 with regression coverage for P09. Keep all daily operations usable without AI. The owner requested local Phase 6A implementation following the hosted database checks.

### Phase 5A — Individual access and audit

1. Owners open **Home → Manage employees**. Enter a name and email, review and confirm. Copy the sign-in link and share it privately. The app sends no invitation email. Employees create an individual Supabase account or sign in with the invited address, verify it and select **Join shop** on onboarding. A user can have one active shop. No shared credentials or ownership transfers.
2. Pending invitations expire in seven days. Cancel a pending or expired invite before replacing it. Revoke an active employee to block subsequent requests. Already rendered information may remain visible until the next request or refresh. Re-inviting requires a fresh acceptance. History retains prior names and identities.
3. On **Activity**, submit a search and combine it with date, type, employee and source filters. Owners can inspect everyone’s entries. Employees see their own history and operational balances. They cannot access other actors’ raw ledger rows, financial summaries, the roster or reversal commands.
4. Owners can open a transaction in Activity, choose **Reverse transaction**, give a reason, review the exact inverse and confirm. The original and reversal show linked receipt IDs. Stock and debt cannot go negative. Resolve conflicting repayments or stock changes first. Product and customer records remain. Use **Inventory → Edit product** to change a label, selling price or alert. After an opening debt reversal use **Udhar → Add opening udhar** on the same customer.
5. Entries use the [shared validation](../src/modules/transactions/domain.ts), [review](../src/modules/transactions/review.ts) and [server action](../src/modules/transactions/actions.ts). Each successful mutation records an append-only event. Onboarding and joining use their existing identity or invitation as the retry boundary. Manual and voice commands retain separate fixed sources and share one receipt contract.

### Phase 5B — Employee restrictions and authorized pricing

- Employee Home offers New sale and Repayment. Udhar permits creating a customer without opening debt. Inventory permits reading stock and personal movements. Hide owner-only shortcuts, including nested forms and the Voice menu. The Server Action and private SQL command independently restrict operations.
- Owners set selling prices in Inventory. All sale lines require a configured price. Employees use that exact amount without waiting for approval. An owner may charge a different price for this sale with a nonblank reason on each changed line. Review and Activity show the original price and reason. Do not edit the catalogue as a side effect.
- The customer directory for employees includes names and masked phone suffixes. Fetch individual outstanding balances on demand. Full customer rows, bulk debt, financial summaries and other actors' history remain owner-only. Repeated individual lookups remain possible.
- The [permissions migration](../supabase/migrations/20261230110000_employee_permissions.sql) follows the [employee audit migration](../supabase/migrations/20261229133010_employee_audit.sql). It adds nullable historical price fields, restricts reads, validates every line under product locks and preserves older receipt retries. Never infer historical list prices.

### Setup and verification gate

1. Keep email/password and Confirm email enabled, anonymous sign-in disabled and confirmation redirects configured. Keep the existing restricted posting login and verified TLS. No new services or credentials are required.
2. Run the matching 5B application before inviting staff. Never release 5A's wider permissions alone. Do not apply seeds or replay prior migrations on a hosted shop.
3. No active employee membership was present during hosted verification. With two separate verified accounts in an approved environment, check onboarding, invitation, authenticated PostgREST membership embedding, customer lookup, permitted and denied operations, history, retry and revocation. Verify with the owner before pilot rollout.

### Hosted database verification — 1 January 2027

- Apni Dukaan production matched the first six versions and all 344 preflight catalogue entries. After approval, Supabase CLI 3.8.0 applied only `20261229133010_employee_audit.sql` followed by `20261230110000_employee_permissions.sql`. All eight versions matched in `migration list --remote`. The final `db push --remote --dry-run --skip-vault` returned zero pending migrations, seeds or roles.
- All 413 checked catalogue entries matched the disposable database, including RLS on 15 tables, 55 policies, role and function privileges, function bodies, constraints, indexes and four enabled triggers.
- Read-only checks found no inconsistencies in actor and source attribution, receipt and document links, totals, stock, udhar, repayments, price overrides or reversals. Application roles cannot update or delete posted history.
- The restricted login could neither read audit or membership tables directly nor invoke the owner helper or select an entry source through the core function. Random nonmember IDs were denied prices and both manual and voice posting. Anonymous PostgREST requests for shop membership, invitations, customer balance, snapshot and history all returned HTTP 401 with SQLSTATE 42501. No production test accounts or transactions were created.

### Local evidence

On 30 December 2026, type checking, lint, 47 Vitest tests, the production build, `npm run test:db` and `npm run test:workflows` passed. All 51 Chromium cases passed across phone, tablet and desktop sizes. Coverage includes expired invitations, staff menu restrictions, customer privacy, altered list and charged prices, unauthorized voice proposals, independent override reasons per line and replays after a price change.

The [membership lifecycle](../supabase/tests/employees.sql) and [forged submission](../supabase/tests/permissions.sql) suites passed again on disposable PostgreSQL 18 on 1 January 2027. The [runner](../supabase/tests/run.sh) also covers fresh setup, the [5A to 5B upgrade](../supabase/tests/permissions_upgrade.sql), rollback, tenant isolation and concurrency. [Browser coverage](../tests/employees.spec.ts) uses real SQL with synthetic Auth and PostgREST.

## Revised roadmap

| Phase | Scope and gate |
| --- | --- |
| 1–4 | Existing mobile shell, Supabase access, manual posting and voice proposals. |
| 5A | Verify employee accounts, invitations, audit attribution, revocation and owner reversals. |
| 5B | Restrict operations and prices at all three layers. Hosted database checks passed. Keep the live Auth walkthrough open for rollout. |
| 6A | P12. Whole bags and separate loose stock, frequent products and a ten-second ordinary sale target. |
| 6B | P13. Cash or UPI per receipt, partial payments and udhar. Prefer UPI directly to the owner. |
| 6C | P14. Owner dashboard, manual UPI matching, physical observations and daily cash handover. Deduct documented payouts only when funded by collections. Staff counts require independent review. |
| 7 | End-to-end verification, device and recovery checks, pilot deployment. |
| 8 | Universal voice and text agent using the same permissions and confirmed commands. |
| 9 | Accuracy testing and optimization with consented or synthetic examples. |

Phases 6B and 6C are deferred. Preserve voice through Phase 7. Image entry is deferred indefinitely. Exclude GST accounting, advanced analytics, scanners, gateways and additional services. The historical delivery notes below describe earlier releases. Phase 5 supersedes their permissions and pricing assumptions.

## Previous milestone — Voice proposals (P09)

**Implemented.** Owners can dictate a sale, purchase, operating expense or repayment. Phase 5B limits employee proposals to sales and repayments. Voice opens the microphone controls and manual shortcuts. The preview remains a static example.

### Capture and confirmation

1. On HTTPS or localhost, tap Voice and then Start recording. The [speech adapter](../src/modules/voice/speech.ts) uses [browser speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) when available. Hindi and Hinglish use `hi-IN`, English uses `en-IN`. Hinglish is the default and mixed speech accuracy varies by device. The browser may process speech remotely. The [live result list](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognitionEvent/results) replaces provisional words as recognition changes. A locally served Devanagari font supports Hindi text.
2. Stop recording or reach 30 seconds to review without sending anything to Gemini. Edit the transcript and tap Prepare draft from text, or tap Send original recording to use the clip instead. If speech recognition is unavailable, the owner can still record, type a transcript or enter manually. Cancel or leave during capture to release the microphone. The app does not persist recordings or transcripts. Requests already sent to providers cannot be recalled.
3. The [voice endpoint](../src/app/api/voice/route.ts) checks membership, shop and origin for both inputs. It accepts a single nonempty transcript of up to 1,500 characters in a JSON request of at most 6,400 bytes, or 0.25–30 seconds of 16 kHz mono PCM16 WAV (960,044 bytes maximum). Both paths share six attempts per member per minute per server process, a 15-second timeout and no automatic retries. [Gemini](../src/modules/voice/gemini.ts) returns a [strict proposal](../src/modules/voice/proposal.ts) with up to 20 order lines and nullable fields. It has no execution flags, tools or database identifiers. Failures preserve the review for correction or manual entry.
4. The [resolver](../src/modules/voice/resolve.ts) uses the current shop snapshot. A unique, complete name can be selected automatically. Partial and ambiguous matches need a choice. Unstated prices stay blank until entered or an offered selling price is chosen. Check units, quantities, payment terms and customer. Start over discards the draft. Adding a new product or customer requires separate manual confirmation.
5. Review the stock and money effects, then tap Confirm. Edits require a new review. The same server action validates the command and checks the shop again. The [voice migration](../supabase/migrations/20261228170035_voice_entry_source.sql) gives manual and voice submissions separate private functions owned by the RLS-restricted writer. Each passes a fixed source to one atomic implementation. It rejects a source in the payload, preserves existing manual fingerprints and includes the voice source in voice fingerprints. The database rechecks stock, customer balances and submission keys. A retry after an uncertain response uses the original key.

### Local verification

- `npm run typecheck`, `npm run lint`, `npm run build` and all 38 Vitest tests passed. Tests cover interim revisions and retractions, late results, recognition timeout, microphone cleanup, bounded text and audio, malformed proposals and wrong-shop access.
- `npm run test:workflows` passed with disposable PostgreSQL and Chromium. All 42 browser tests passed across mobile, tablet and desktop layouts. The voice tests exercise the waveform, timer, Devanagari rendering, text edits, provider retry, permission denial and audio fallback. An ambiguous udhar sale stays unsaved through correction and review. Double confirmation posts once and Activity shows the voice source. The database suite covers fresh setup, upgrades, grants, retries, rollback, concurrency and isolation.

### Configuration and outstanding verification

- Install dependencies with `npm ci`. Configure the server-only `APNI_DUKAAN_GEMINI_KEY` or `GOOGLE_GENERATIVE_AI_API_KEY`. The provisional default is [Gemini 3.5 Flash-Lite](https://ai.google.dev/gemini-api/docs/models/gemini-3.5-flash-lite). Override `GEMINI_MODEL` with a model supporting [audio input](https://ai.google.dev/gemini-api/docs/audio) and [structured output](https://ai-sdk.dev/docs/ai-sdk-core/generating-structured-data). Never use a public key variable. Manual workflows remain independent of Gemini. Process restarts and multiple instances affect the quota. Set provider spending limits before rollout.
- Hosted Supabase rejected the original function-level `SET kirana.entry_source` with SQLSTATE 42501. Before retrying, the migration was absent from history, the activity default remained `manual` and the voice function was absent. The corrected migration passed fresh installation and upgrade checks on isolated Supabase Postgres 17.12. After deployment, all six versions matched, the CLI dry run was empty and the hosted function bodies and grants matched the tested definitions. RLS policies, constraints and triggers were unchanged. Posting requires the restricted `KIRANA_DATABASE_URL` described below.
- The automated suite uses synthetic Chromium audio, simulated browser recognition events, a simulated Gemini HTTP response and disposable PostgreSQL. Before a pilot, confirm provider retention terms, test real microphones and browsers, and measure Hindi, Hinglish and English recognition, latency and cost on consented or synthetic speech. Matching does not translate or transliterate names across scripts.

## Previous milestone — Manual transactions and live shop screens

**Implemented and tested locally.** This delivery covers manual purchases, sales, full and partial udhar, repayments, operating expenses and counted stock adjustments. It also supplies product and customer creation for new shops. This covers P02–P07. This milestone stops before reversal entry, voice or bill extraction.

### Workflow

- Add a product in Inventory with a fixed unit and an explicit starting count, including zero. Selling price and alert threshold are optional. A count adjustment needs the new physical count and a reason. Review the difference. A changed starting count requires another review.
- Add customers in Udhar. A positive opening balance is optional and requires a reason. Phone or a short identifier helps distinguish similar names. The ledger shows the newest entries first.
- On Home, use Purchase or New sale. Add one or more lines, choose the product and enter the quantity and price. The sale editor offers the catalog price as an explicit choice. Creating a missing product or customer is a separately confirmed operation. It remains saved if the order is cancelled. A matching supplier and bill reference requires another explicit review.
- Choose paid in full, fully on udhar or partly paid. Any unpaid amount requires a customer. Repayments apply to the customer balance, including partial and final payments. Expenses require a description and a positive amount. Review and confirm each draft. When a response is lost, keep the editor open and retry the unchanged submission or inspect Activity in a new tab. There is no durable offline queue.
- The owner workspace uses `shop_snapshot()` for ledger balances, low stock, recent events and Asia/Kolkata daily totals. `shop_activity()` supports date, type, customer and product filters. Both use the current user's RLS policies. Activity loads 20 entries at a time. Catalog and customer lists currently load in full for a small shop. Preview-only data stays under `/preview`.

### Deployment requirements

1. The [manual transaction migration](../supabase/migrations/20261228150127_manual_transactions.sql) follows the four hosted versions described below. It was already applied when the voice migration was corrected. Do not replay it or seed a hosted project.
2. The migration creates `kirana_writer`, a non-login function owner subject to RLS, and `kirana_app`, a restricted login with no password in source control. Provision a strong password for only `kirana_app` through the environment's secure database administration process. Set the server-only `KIRANA_DATABASE_URL` to its PostgreSQL pooler URI with the project-specific username `kirana_app.<project-ref>`, URL-encoded password, host, port and database, without query parameters. Keep it out of browser variables, logs and version control. Remote connections require verified TLS. The [server adapter](../src/lib/server/posting.ts) disables prepared statements for transaction pooling. Never use the admin or service role for posting.
3. For a Supabase pooler requiring a custom trust chain, place its CA bundle in `supabase-ca.pem` at the project root or set the server-only `KIRANA_DATABASE_CA` to the PEM contents. The environment value takes precedence and accepts literal newlines or escaped `\n`. The local PEM is gitignored, so provision the bundle separately when deploying. Restart the server after changing certificate configuration. Keep certificate and hostname verification enabled.
4. The [Server Action](../src/modules/transactions/actions.ts) verifies the member and current shop, validates the payload with Zod and checks listed prices before posting sales. The command rechecks membership, serializes each submission key, compares the normalized payload fingerprint and returns the original event UUID for retries. It locks products in ID order before the customer, recomputes rounded lines and commits the header, lines, signed movements, credit effects, activity and receipt together. No browser role has access to the posting command. The server login is trusted to supply only the verified actor.

### Verification and open checks

- TypeScript, lint, production build and 17 Vitest tests passed. Exact arithmetic uses integer paise and thousandths, with half-up rounding per line. Pieces and packs must be whole. No negative stock, advances, silent price selection or implicit customer creation.
- `npm run test:db` exercises a disposable PostgreSQL cluster. Tests cover shop isolation, changed keys, repeated product lines, stale counts, duplicate bills, half-paisa rounding and rollback after a forced credit ledger failure. Separate sessions race the same submission, the final stock and the remaining debt. A seeded upgrade also passed in an isolated Supabase PostgreSQL 17.12.0.012 container with Auth helper fixtures.
- Run `npm run build` then `npm run test:workflows` with the PostgreSQL tools and Chromium described below. The runner starts a private Unix-socket database and a loopback Auth/API fixture. It executes real SQL as the restricted application role and reads as authenticated tenants. The mobile test drops a successful sale response and retries. All 27 browser cases passed across mobile, tablet and desktop. Standalone `npm run test:e2e` skips the three database-dependent journeys.
- Hosted pooler connection and full live Auth/PostgREST posting are unverified. Thresholds can be set at creation. Editing catalog details, linked reversals and replacing an opening debt remain outside this delivery. Confirm the rounding and duplicate bill policies with pilot shops before rollout.

## Previous milestone — Phase 2 database and authentication

**Implemented and verified locally.** This milestone covers email/password authentication, owner onboarding, the tenant schema, seed data and isolation tests. This delivery covers owner access in P01 and the database foundations for subsequent journeys. Inventory entry and posting workflows remain pending.

### Owner journey

- Open `/auth` to sign in, create an account or request a password reset. Supabase handles email confirmation and recovery. Open the link in the initiating browser for the [PKCE exchange](https://supabase.com/docs/guides/auth/sessions/pkce-flow). Only the fixed application destinations for account access and password reset are used.
- The [Supabase SSR](https://supabase.com/docs/guides/auth/server-side/nextjs) client stores sessions in HTTP-only cookies. Next.js Proxy refreshes them. Protected pages independently verify identity with `getUser()` and load the shop through the user's RLS-scoped session. Sign out from the shop profile. A full navigation discards the previous owner's router state.
- New owners go to `/onboarding`. The server validates the name and invokes `public.onboard_shop(shop_name)`. It accepts no owner ID or shop ID. The invoker wrapper calls a private function owned by a restricted non-login role. That function resolves the owner from the verified request, locks the owner's setup attempt and creates both rows atomically. Repeated setup returns the existing shop.
- The MVP permits one owner per shop and one shop per owner. Registered owners see their shop name, India-local date and the existing navigation. Empty shops start with zero totals. The app distinguishes failed reads, empty sections and existing records whose business views are still pending.

### Supabase clients and rendering

- [Server client](../src/lib/server/supabase.ts) creates a request-scoped client. [Proxy](../src/proxy.ts) handles session refresh in Next.js 16. Owner actions and protected reads run on the server. The [browser helper](../src/lib/client/supabase.ts) uses only the public URL and publishable key. It has no owner session and disables session persistence, URL detection and automatic refresh. No business tables are public.
- The auth, onboarding, workspace and preview routes wrap their request-dependent components in Suspense. This lets Next.js stream the session checks and other dynamic data while keeping Cache Components and partial prefetching enabled. Never cache an owner's identity or shop across requests.

### Setup

1. Install dependencies with `npm ci`. Set `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `APP_URL` in `.env.local` using [the example](../.env.example). Keep the existing file if already configured. The app also requires the restricted database URL for posting and invitations.
2. For a fresh local Supabase environment, run `npx supabase start` with Docker available. The [local configuration](../supabase/config.toml) enables the sample seed. Create new [versioned migrations](../supabase/migrations) with `npx supabase migration new <name>` using the repository's CLI dependency. For a hosted project, obtain approval before linking or applying migrations. Review migration history and apply only pending files in timestamp order. The migration role needs permission to create the restricted onboarding role. Keep the `private` schema outside the Data API's exposed schemas.
3. Enable email/password sign-in, disable anonymous sign-ins and set the Auth Site URL to the application origin. The local default is `http://localhost:3000`. Set `APP_URL` to the actual HTTPS origin before deploying. Allow both `/auth/confirm` and `/auth/confirm?flow=recovery` as absolute [redirect URLs](https://supabase.com/docs/guides/local-development/cli/config). Keep the confirmation and recovery templates linked to the Supabase confirmation URL.
4. Run `npm run dev`. Register a new test owner for interactive access. The two [seed identities](../supabase/seed.sql) are passwordless SQL fixtures with no login provider. Never apply the seed or test bootstrap to a live shop. The first fixture follows the reconciliation example below. The second uses the same product and customer names with different amounts.

### Hosted onboarding correction and migration history

The original SQL Editor setup created the two base schemas without migration history. The hosted `postgres` role cannot delegate access to the managed `auth` schema. The first script's grants can therefore produce warnings and leave onboarding unable to resolve `auth.uid()`. The [correction](../supabase/migrations/20261228000300_onboarding_identity.sql) sorts after the two base scripts and before the inventory integrity migration. Keep the original files unchanged.

- The private invoker helper reads [PostgREST transaction claims](https://docs.postgrest.org/en/stable/references/transactions.html#request-headers-cookies-and-jwt-claims) from the verified request. It requires the `authenticated` role, an explicit boolean `is_anonymous: false` and a UUID subject. Missing claims fail closed. This assumes the [Supabase token fields](https://supabase.com/docs/guides/auth/jwt-fields) are retained. Never expose arbitrary SQL or a facility to set request claims to API users.
- Only the onboarding role receives execution rights on the helper. The private command and its three RLS policies use the same owner check. The public signature, user read policies, membership constraints and client grants stay unchanged. The migration temporarily inherits the function owner's rights to replace its definition, then revokes that membership. Installers with grant options also remove obsolete direct Auth grants.
- After approval, the correction ran in one hosted transaction. The corrected schema and permissions matched the local baseline. History was repaired for `20261228000100`, `20261228000200` and `20261228000300`. The dry run listed only `20261228101707_inventory_ledger_integrity.sql`, which was then applied without seeds or vault changes.
- The final comparison matched all 369 catalog entries, including RLS on all 14 tables and three enabled inventory and activity triggers. Supabase CLI 3.8.0 reported all four local and hosted versions aligned via `npx supabase migration list --remote`. The final `npx supabase db push --remote --dry-run --skip-vault` reported no pending migrations. Do not replay the base scripts or repeat the repair.

### Database guarantees and boundaries

- The first migration establishes shops, memberships and the onboarding command. The second defines products, customers, activity events, purchases and lines, sales and lines, inventory movements, customer ledger entries, repayments, expenses and private idempotency records.
- The inventory integrity migration makes movements and activity events append-only. It locks each affected product before reading its ledger, rejects stock below zero and requires each reversal movement to negate the original product movement. Use the default read committed isolation level for stock writes. Repeatable read is rejected because its snapshot can predate the product lock. Future commands must lock multiple products in ID order.
- [Row level security](https://supabase.com/docs/guides/database/postgres/row-level-security) restricts business reads to the current membership. Anonymous API clients have no table access. Authenticated clients cannot directly insert, update or delete business rows. Idempotency records have no client read grant. Composite keys prevent cross-shop links, including attempts by privileged writers.
- Money uses integer paise. Exact quantities allow up to three decimal places and require whole pieces or packs. Line amounts are computed from snapshot prices with per-line half-up rounding. Other constraints cover signs, credit customer requirements, receipt bounds, event types, reversal references and submission key uniqueness.
- The original four migrations established the constraints. The manual transaction milestone above adds the commands for stock and debt effects, header-to-line reconciliation and idempotent posting. Linked reversals remain pending.

### Verification and open checks

- `npm run lint`, `npm run typecheck`, `npm test` (10 tests) and `npm run build` passed. An isolated Next.js development server reproduced the uncached data warning before the fix. Reopening the routes and navigating from sign-in to password recovery produced no such warning after the fix.
- `npm run test:db` passed with PostgreSQL 18.7. Run as a non-root user with Bash, `psql` and PostgreSQL server tools. Set `PG_BINDIR` to the directory containing `initdb` and `pg_ctl` if needed. The script creates a temporary cluster on a private Unix socket. The CLI checks migration discovery in dry-run mode against that socket. The restricted migration role reproduces the original permission error, then tests the correction on populated tables before the inventory triggers exist. The suite also checks a fresh installation with two seed runs. The script removes the temporary cluster and never uses the application's credentials.
- The SQL suite checks both tenant directions, anonymous and direct-write denial, membership removal, invalid amounts and quantities, cross-shop references, duplicate submission keys, rollback after failed setup, concurrent onboarding, ledger immutability, stock reversals and competing deductions against the last two packs. The disposable cluster supplies minimal Supabase Auth roles, `auth.users`, `auth.uid()` and `auth.jwt()`.
- Install Chromium and its dependencies with `npx playwright install --with-deps chromium` in a suitable environment. Run `npm run build` before `npm run test:e2e`. All 24 tests passed at phone, tablet and desktop sizes. Playwright starts the app and a loopback-only Auth and PostgREST HTTP fixture on ports 3210 and 3211. Tests use the real Supabase client with synthetic accounts.
- The correction also passed upgrade and clean-install checks on a network-isolated `supabase/postgres:17.12.0.012` container with separate Auth helper fixtures for `auth.uid()` and `auth.jwt()`. The restricted `postgres` role ran the SQL. These checks stopped before inventory integrity. All nine owner Playwright cases passed on rerun against the HTTP fixture. Live Auth, PostgREST, session expiry and hosted onboarding after correction remain unverified. No hosted changes were made during preparation.

## Previous milestone — Mock application shell

The synthetic Sharma Kirana snapshot remains separate from owner sessions. Open `/preview`, `/preview/inventory`, `/preview/udhar` or `/preview/activity` in development. Production builds disable these routes unless `KIRANA_PREVIEW=1` is explicitly set for the isolated browser suite. Leave it unset in deployments.

The preview includes search, filters, detail sheets, sample shortcuts and voice examples without recording or posting. Append `?state=loading`, `?state=empty` or `?state=error` to a preview URL to inspect fallback states. These switches never enable sample data on protected routes.

### Development hydration checks

Browser extensions can add `fdprocessedid` to server-rendered form controls before React hydrates them. The [client startup hook](../src/instrumentation-client.ts) removes only this marker in development, including on controls streamed into the initial document. The observer disconnects at page load. Production leaves extension attributes untouched. React hydration diagnostics stay enabled.

Run `KIRANA_TEST_DEV=1 npm run test:e2e -- tests/owner.spec.ts --grep "hydrate with"` with the normal development server stopped. The test simulates extension injection on Activity and Udhar. The default browser suite tests the production build. To identify a local extension, compare the same page in a clean browser profile.

## Delivery rules

- Work in order. Each phase depends on the preceding gates. Resolve the applicable [product decisions](PRODUCT.md#assumptions-and-decision-register) before committing dependent schemas or behavior.
- Deliver a working user journey with migrations, policies, validation, accessible mobile UI and tests together. Keep manual entry usable throughout AI rollout.
- For each phase, run lint, strict type checking, affected tests and a production build. Exercise database changes against a disposable Supabase environment with two shops. Verify clean setup and upgrade from the previous phase.
- Record the executed checks and remaining limitations. Keep credentials, real shop data and customer media out of version control, test fixtures and logs.

## Shared verification scenarios

### One-day reconciliation

Use a fresh shop, a single product with a threshold of 2 and a customer with no opening debt. Run these steps on the same local day.

| Action | Stock | Outstanding | Expected effect |
| --- | ---: | ---: | --- |
| Open with 5 units | 5 | ₹0 | No trading totals |
| Buy 2 at ₹10 | 7 | ₹0 | Purchases ₹20 |
| Sell 5 at ₹15, receive ₹25 | 2 | ₹50 | Sales ₹75, new udhar ₹50, alert visible |
| Record a ₹20 repayment | 2 | ₹30 | Repayments ₹20, sales still ₹75 |
| Record a ₹7 expense | 2 | ₹30 | Expenses ₹7, purchases still ₹20 |
| Retry the identical sale submission | 2 | ₹30 | Original receipt, no additional event |
| Advance past local midnight | 2 | ₹30 | Fresh daily totals, alert and debt retained |

### Coverage by layer

| Layer | Required evidence |
| --- | --- |
| Vitest | Exact arithmetic, rounding, units, settlement rules, day boundaries, proposal parsing and missing-field handling |
| PostgreSQL integration | Tenant isolation, constraints, ordered locking under concurrent sessions, rollback, idempotency, reversal integrity, employee permissions and ledger reconciliation |
| Playwright | P01–P12 on mobile, confirmation and cancellation, error recovery, duplicate taps, sign-out and manual fallback with mocked AI |
| Device and provider evaluation | Installation, capture permissions, real recording formats, speech quality against agreed pilot targets |
