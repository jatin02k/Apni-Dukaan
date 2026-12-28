# Kirana Agent implementation roadmap

Use [Product](PRODUCT.md) for journey IDs and acceptance criteria, [Architecture](ARCHITECTURE.md) for data and command contracts, and [AGENTS.md](../AGENTS.md) for repository rules.

## Current milestone — Mock application shell

**Complete for UI preview.** The numbered production phases below remain open. This milestone exercises portions of the planned journeys with a fixed, synthetic two-day snapshot of Sharma Kirana. “Today” means 28 December 2026 in this sample. The screens use the same products, customer balances and transactions.

| Route | Working preview |
| --- | --- |
| `/` | Daily sales, received amount, new credit, purchases, expenses, repayments, outstanding udhar, low-stock alerts and recent activity |
| `/inventory` | Product search, stock filters, pack sizes, prices and product details. The bell and low-stock link open `/inventory?filter=low`. |
| `/udhar` | Customer search, outstanding and settled filters, balances and individual ledger details |
| `/activity` | Today and yesterday grouped by day, date and transaction filters, and entry details |

The shared shell includes locally bundled DM Sans, design tokens, a persistent bottom navigation bar, a central Voice button and keyboard-accessible dialogs. Voice and transaction shortcuts open illustrative previews only. No microphone access, AI requests, authentication, database, uploads, posting or persistence are connected. PWA installation and verification on physical devices remain open.

### Preview and verification

- Run `npm ci` and `npm run dev` to browse the screens. Append `?state=loading`, `?state=empty` or `?state=error` to any route to hold a preview state. Remove the parameter to exit loading. **View sample data** and **Try again** return to the populated screen. Unmatched searches and filters offer **Clear filters**.
- Run `npm run lint`, `npm run typecheck` and `npm test`. Vitest covers Indian currency formatting, stock thresholds and reconciliation of the sample totals.
- Install Chromium and its runtime dependencies with `npx playwright install --with-deps chromium` in a suitable development or CI environment. Run `npm run build` before `npm run test:e2e`. Playwright starts the production server on port 3210 and captures screen previews under `test-results/`.
- The milestone passed lint, strict type checking, a production build, 3 unit tests and 15 Chromium tests at 360 × 800, 800 × 1024 and 1366 × 900. Browser checks cover navigation, horizontal overflow, control size, keyboard focus, dialogs, search, filters and state recovery. Physical devices, assistive technologies and other browser engines still need verification.

## Starting point

At the documentation baseline the repository contains a Next.js 16.5.3 App Router starter, React 19.3.1, strict TypeScript, Tailwind CSS v4, a shadcn Base UI button and npm lockfile. Cache Components and partial prefetching are enabled. The starter page, metadata and theme are placeholders. There are no application migrations, business modules, AI integrations or test suites yet.

The starter provided `npm run dev`, `npm run lint`, `npm run build` and `npm run start`. The mock milestone added the checks above. Read the relevant installed Next.js guides before changing framework code.

## Delivery rules

- Work in order. Each phase depends on the preceding gates. Resolve the applicable [product decisions](PRODUCT.md#assumptions-and-decision-register) before committing dependent schemas or behavior.
- Deliver a working user journey with migrations, policies, validation, accessible mobile UI and tests together. Keep manual entry usable throughout AI rollout.
- For each phase, run lint, strict type checking, affected tests and a production build. Exercise database changes against a disposable Supabase environment with two shops. Verify clean setup and upgrade from the previous phase.
- Record the executed checks and remaining limitations. Keep credentials, real shop data and customer media out of version control, test fixtures and logs.

## Phase 0 — Establish the development baseline

**Prerequisite** — The existing npm starter and access to a disposable Supabase environment.

- Verify the clean install and baseline checks. Define server-only and browser-safe environment variables, validate configuration with Zod and provide a sanitized example. Require AI credentials only when enabling AI features.
- Set up Supabase migrations, a restricted server database connection and synthetic fixtures. Keep production credentials out of local and CI test runs.
- Extend the existing Vitest and Playwright suites to the production flows. Add a database integration test script and document its setup.
- Establish shared exact money parsing, quantity validation, time boundaries and typed validation errors. Keep these functions independent of the UI.

**Exit gate** — A clean checkout can run the documented checks. A smoke test renders the app. Tests reject malformed money, demonstrate exact paise conversion and verify India-local midnight. Missing required configuration fails safely without printing secrets.

## Phase 1 — Owner access and mobile shell

**Prerequisite** — Phase 0 and the owner, sign-in and business-day decisions.

- Add shops, memberships, access policies and idempotent owner onboarding. Implement sign-in, recovery, sign-out and authenticated request handling.
- Connect the [mobile shell](PRODUCT.md#mobile-experience) to authenticated shop identity. Add manifest, installation icons, standalone launch and online connectivity feedback. Keep mock data and preview switches out of production shop sessions. Connect each destination as its phase lands.
- Test permission boundaries on direct reads and server requests. Use request-time rendering for protected content.

**Exit gate · P01** — Two owners see only their shops. Repeated setup is safe. Sign-out and back navigation reveal no previous shop data. The shell works at 360 CSS pixels and launches from a supported phone's home screen over HTTPS.

## Phase 2 — Inventory and posting foundation

**Prerequisite** — Phase 1 and a confirmed quantity and shortage policy.

- Add products, activity events, inventory movements and idempotency records. Establish the common transactional command pattern, membership checks, deterministic locking and receipt lookup.
- Build product search, explicit opening counts, threshold editing, product detail and reasoned count corrections. Derive stock from the movement ledger.
- Show low-stock results and an entry point to restock. Preserve the difference between disabled alerts and a zero threshold.

**Exit gate · P02, P07 stock checks** — Verify whole and fractional units, threshold equality, duplicate submissions, stale counts and simultaneous corrections. A forced error leaves no partial movement, event or idempotency record. The same key with changed data fails.

## Phase 3 — Manual purchases

**Prerequisite** — Phase 2 and agreed rounding and bill scope.

- Add purchase headers and items with price and label snapshots. Build the reusable line editor, review totals and purchase command.
- Recompute totals, validate products and post the purchase, movements, activity and receipt atomically. Include optional supplier and bill details.
- Support explicit resolution of unknown products and possible duplicate bill references.

**Exit gate · P03** — A valid multi-line purchase increases each stock count exactly once. Invalid lines and cross-shop product IDs roll back the entire purchase. Repeated products aggregate correctly. Verify a fractional line at a half-paisa boundary and a retry after a lost response.

## Phase 4 — Sales, udhar and repayments

**Prerequisite** — Phase 3 and the opening debt and settlement decisions.

- Add customers, sales, sale items, repayments and customer ledger entries. Support customer disambiguation, one opening balance, customer history and outstanding totals.
- Reuse line review for fully paid, partially paid and fully unpaid sales. Post stock and credit effects together. Add manual repayment review and receipt handling.
- Reject insufficient stock, invalid amounts and missing credit customers under lock. Show users how to resolve conflicts.

**Exit gate · P04, P05** — A ₹75 sale with ₹25 received creates ₹50 debt. A ₹20 repayment leaves ₹30. A full settlement clears it. Verify concurrent attempts to sell the last unit and to repay the same balance. Only valid submissions commit. A failed credit entry rolls back its sale and stock movements.

## Phase 5 — Expenses, reporting and corrections

**Prerequisite** — Phase 4 and the correction and reporting decisions.

- Add expense entry and integrate all manual shortcuts on Home. Build daily totals, current outstanding debt and linked low-stock rows.
- Add paginated Activity with date and type filters, historical details, source and linked reversals. Require a reason and show the inverse effect before confirming.
- Test posting-day reversal accounting and the difference between daily flows and current balances. Reconcile dashboard results against transaction headers and both ledgers.

**Exit gate · P06–P08** — Complete the reconciliation scenario below. Verify midnight rollover, historical prices after catalog changes, same-day and later reversals, double reversal prevention and rejection of invalid resulting balances. All manual workflows are usable without AI credentials.

## Phase 6 — Voice proposals

**Prerequisite** — Phase 5, working manual commands and agreed audio handling, model evaluation criteria and usage limits.

- Add the Gemini provider through the Vercel AI SDK, authenticated media handling and structured Zod proposal schemas. Keep extraction isolated from database commands.
- Implement the central Voice control, microphone permissions, recording lifecycle, cancellation and manual fallback. Support one sale, purchase, expense or repayment per recording.
- Resolve shop-scoped candidates and show editable review. Reuse the manual submission path only after explicit confirmation. Recheck stale stock and balances.
- Use synthetic or consented evaluation recordings across the proposed speech languages. Measure intent, quantities, amounts, ambiguity handling, latency and cost against the agreed targets. Mock the provider in deterministic tests.

**Exit gate · P09** — Confirm that extraction, edits, cancellation, failures and unsolicited instructions cause no postings. Unclear names and missing amounts stay unresolved. Verify denied permissions, malformed output, timeout, changed stock and duplicate confirmation. Manual entry remains available during a provider outage.

## Phase 7 — Handwritten purchase bills

**Prerequisite** — Phases 3 and 6, validated bill scope and agreed retention and deletion rules.

- Add camera and file selection, preview, image validation and purchase-only extraction. Reuse line review, product matching and purchase confirmation.
- Add private Storage policies, attachment references and cleanup of abandoned uploads. Keep storage operations outside the database transaction. Resolve unknown submission outcomes before cleanup.
- Test representative handwritten bills with missing quantities, illegible prices, duplicate products, conflicting totals and unsupported charge lines. Use sanitized or synthetic images.

**Exit gate · P10** — A corrected and confirmed bill creates exactly one purchase with the reviewed stock changes. Unresolved or cancelled bills create none. Validate isolation of image reads and writes, upload failure, retry, orphan cleanup and preservation of an image linked to a committed purchase.

## Phase 8 — Production readiness and pilot

**Prerequisite** — Phases 0–7, all MVP acceptance criteria and decisions affecting pilot data resolved.

- Run the full suite against an isolated production-like environment. Exercise permission revocation, concurrent writes, denied direct table access, cross-shop reports and attachments, network loss during posting and model outages.
- Test the installed app on target phones. Check focus, contrast, touch targets, long labels, keyboard overlap, microphone and camera behavior, and slow connections.
- Rehearse migration deployment and recovery against a disposable copy. Verify backup restoration and ledger reconciliation. Deploy compatible schema changes before dependent application changes. Keep the previous compatible build available.
- Pilot with limited shops. Monitor redacted errors, latency, AI failures and costs, duplicate retries and ledger discrepancies. Disable affected AI entry points if extraction degrades. Pause affected writes on integrity or isolation failures, investigate and reconcile before resuming.

**Exit gate · P01–P10** — Record results for every journey, a successful recovery rehearsal and the disposition of open decisions. Block rollout on data leakage, unconfirmed AI writes, duplicate postings, ledger discrepancies or inaccessible manual entry.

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
| PostgreSQL and Storage integration | Tenant isolation, constraints, ordered locking under concurrent sessions, rollback, idempotency, reversal integrity, attachment permissions and ledger reconciliation |
| Playwright | P01–P10 on mobile, confirmation and cancellation, error recovery, duplicate taps, sign-out and manual fallback with mocked AI |
| Device and provider evaluation | Installation, capture permissions, real recording formats, representative handwriting and speech quality against agreed pilot targets |
