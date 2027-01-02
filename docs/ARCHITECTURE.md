# Apni Dukaan architecture

This is the target design for the [MVP journeys](PRODUCT.md). [Implementation](IMPLEMENTATION.md) describes when each capability is introduced. The [decision register](PRODUCT.md#assumptions-and-decision-register) owns provisional product rules.

## Runtime and boundaries

Deploy one Next.js App Router application backed by one Supabase project per environment. Use Supabase Auth for identity, PostgreSQL for business data. Call Gemini through the Vercel AI SDK on the server. No separate AI service, message broker, vector database, offline queue or additional reporting store is needed.

| Boundary | Responsibility |
| --- | --- |
| App Router | Server Components render authenticated reads. Client Components handle forms, capture, review and pending states. Server Actions accept explicit submissions. Route Handlers accept bounded media requests. |
| Identity and shops | Verify the session, resolve membership, authorize access and onboard an owner atomically. |
| Inventory | Own product definitions, stock counts, movement rules and low-stock queries. |
| Purchases and sales | Validate line items, preserve transaction prices and coordinate stock effects. Sales also coordinate credit effects. |
| Credit and expenses | Maintain customer records, debt entries and repayments. Record operating expenses separately. |
| Activity and reporting | Read committed events, reversals and ledgers. Compute daily figures and current balances. |
| AI | Convert untrusted audio or a reviewed transcript into incomplete proposals. Have no dependency on posting commands. |
| Server adapters | Encapsulate Supabase, database functions, Gemini and delivery of typed results. Return minimal typed results. |

Keep routes under `src/app`, feature code under `src/modules/<domain>`, reusable UI under `src/components` and shared server adapters under `src/lib/server`. Domain calculations and Zod schemas must be testable without React or external services. Keep integration modules server-only. Use versioned SQL migrations under `supabase/migrations`.

The existing configuration enables Cache Components and partial prefetching. Keep the shared shell free of shop data. Resolve session-dependent reads at request time inside appropriate Suspense boundaries. Avoid shared caching of protected data. Refresh affected views after a commit and clear client state on sign-out. Do not put shop records, media or pending submissions in a service worker or durable browser queue.

## Identity and isolation

- Verify the Supabase session on the server for every protected request. Resolve the actor from verified identity. Check current membership even when a shop ID came from a previously rendered page. Treat all client IDs, amounts and source labels as untrusted.
- Use the user's Supabase session for reads. Enable [row level security](https://supabase.com/docs/guides/database/postgres/row-level-security) on tenant tables, restrict grants and scope reads to membership. Allow membership reads for the current user's own rows without recursive policy lookups. Apply the same restrictions to reports and joined reads.
- Use a server-only, restricted PostgreSQL connection through Supabase's pooler to call posting functions in a non-exposed schema. Give the caller execute access only to the required commands. Deny browser roles direct business writes and execution of private commands. Keep elevated keys out of request paths.
- Pass the server-verified actor to each command. Recheck membership inside the function. For privileged functions, use a dedicated least-privilege owner, a fixed empty search path, qualified names and explicit grants. Revoke default public execution. Enforce shop predicates and tenant-safe references even inside privileged code. Follow [Supabase function guidance](https://supabase.com/docs/guides/database/functions).
- Self-service onboarding creates only an owner of a new shop. In one command, lock the verified owner's onboarding attempt, create their shop and owner membership together, or return the existing shop. Enforce unique ownership for the MVP. No client can grant itself membership in another shop.

### Phase 5 access model

Resolve the role through the RLS-filtered membership join on every server request. Keep the membership policy limited to the caller’s active row. The partial unique indexes allow one active shop per account and one owner per shop. Historical pairs remain valid foreign key targets. Owner onboarding now emits a shop creation event once.

Owners manage email invitations through the manual command. The server obtains the confirmed email and actor from Supabase Auth `getUser()`. Only the restricted server login can call the private invitation functions. Membership acceptance locks the matching invitation and serializes against onboarding for that actor. A retry of an accepted invitation returns its shop. Cancellation, expiry, another account, another active shop or revocation prevent reuse. A fresh invite can reactivate the original membership. The application never receives an Auth administration key.

Employees see their own receipts, lines and ledger rows. Owner-only RLS policies protect the roster and other actors’ activity. The invoker snapshot returns null totals to employees. It uses `private.current_balances()`, a fixed-path, RLS-constrained function resolving the caller from verified request claims, for stock and customer balances. Owners receive all balances. Phase 5B limits employee snapshots to product stock and a directory of customer names, masked phone suffixes and IDs. Customer table reads are owner-only. The selected customer balance is fetched through the membership-scoped `customer_balance` RPC. A missing or failed balance stays unknown and blocks review. Individual lookups are authorized for operations and can still be repeated. Owners see all events and financial summaries. Search and filters run in `shop_history` before pagination. `shop_activity` retains its older signature.

The writer checks active membership under a shared actor lock. Revocation takes the exclusive lock so earlier writes finish first. All postings use read committed isolation. Owner-only actions are checked in the Server Action and inside the shared command before any new effects. The issuer of an access change and the affected account are separate identities. Product changes check a revision under lock. Old stock events use the original pre-edit product label. New events preserve display labels and product changes in event details.

### Phase 5B posting restrictions

The employee allowlist admits sales at the current listed price, repayments and customer creation without opening debt. Reject embedded opening balances as well as separate opening commands. Keep purchasing, expenses, opening stock, count corrections, catalogue changes, team management and reversals owner-only. Filter manual shortcuts and voice drafts, validate the complete command in the Server Action and recheck in PostgreSQL. Employee voice access covers only sales and repayments.

Sale lines include the reviewed list price. A differing charge requires an owner and a nonblank per-line reason. The server checks the restricted `private.sale_prices` result, using the verified actor and shop. A prior submission key proceeds to the authoritative fingerprint comparison. The posting command checks each price against the locked product even for repeated lines. This prevents stale and forged prices without breaking same-key retries. The immutable receipt records the list price, charged price and reason. Legacy list prices remain unknown. No migration rewrites posted rows.

### Phase 6A inventory and counter

Keep the existing four selling units. A bag uses `pack`. Its optional canonical size, such as `30 kg` or `12 pcs`, is stored in `pack_size` and appended to the product name in the posting command. This reuses the shop's unique name index, product search and receipt label snapshots. Keep historical labels intact. Once any movement exists, including a reversed movement, preserve size so a later reversal cannot return a different package. A loose product has a separate ID. No conversion between ledgers occurs.

Restrict authenticated product reads to named operational columns. Only the RLS-constrained writer can return the purchase default through `private.counter_products()` after checking active owner membership. The employee snapshot returns null cost and the server rejects a non-null employee cost. Owner-created catalogue events retain previous and new costs. The purchase form suggests the default for manual entry. Actual purchase lines remain independent.

The same helper ranks products by lifetime unreversed sale movements, one per receipt and product, with product ID as a stable tie-break. Share at most six ranks across the shop. Keep counts, turnover and other actors' receipts private. Hide out-of-stock and unpriced products from quick picks. All products remain searchable. Derive the ranks in the existing snapshot request without a cache or new write path.

The [counter](../src/modules/transactions/sale-counter.tsx) keeps a single line per product. The [basket calculation](../src/modules/transactions/counter.ts) uses exact amounts from the shared line reader. **Confirm sale** runs the shared review and submits its validated command once. The editor freezes the reviewed body and key for unknown outcomes. Normal sales and voice share the same server checks, locks and posting functions. New pack lines carry the reviewed size and the locked product must match. A retry still resolves before price, size or balance checks.

### Future Phase 6B and 6C contracts

Extend sales and repayments with a single cash or UPI method for positive receipts. Retain unknown methods on historical data. UPI should preferably reach the owner directly. Owner checks against an independent bank or UPI record are append-only events linked to a reported receipt. Never increase collections twice.

Use net posting-day sales and collections with linked reversals. Display new debt separately from outstanding debt. Compare daily handover with cash sales receipts plus cash repayments minus documented payouts from those funds. Normally purchases and expenses use separate funds and have no effect on expected handover. Record physical observations without ledger effects, including equal counts. Treat staff reports as unverified. Only the owner can post a separate correction. These contracts remain deferred until separately approved.

## Logical data model

Use UUID primary keys, UTC instants stored as `timestamptz` and explicit business constraints. Every shop-owned row carries a required `shop_id`. Give referenced entities a unique `(shop_id, id)` pair and use composite foreign keys for shop-local references. For example, a sale line must belong to both a sale and a product in its own shop. Prevent cascading deletion of posted history.

An activity event is the common header for a posting. Each purchase, sale, expense or repayment uses its event ID as its primary key and as a shop-scoped foreign key to that event. Line items have separate IDs. The event provides one durable reference for ledger effects, idempotency and reversals.

```mermaid
erDiagram
    AUTH_USERS ||--o{ SHOP_MEMBERSHIPS : holds
    SHOPS ||--|{ SHOP_MEMBERSHIPS : authorizes
    SHOPS ||--o{ PRODUCTS : stocks
    SHOPS ||--o{ CUSTOMERS : serves
    SHOPS ||--o{ ACTIVITY_EVENTS : records
    ACTIVITY_EVENTS ||--o| PURCHASES : describes
    PURCHASES ||--|{ PURCHASE_ITEMS : contains
    SHOPS ||--o{ EMPLOYEE_INVITATIONS : issues
    PRODUCTS ||--o{ PURCHASE_ITEMS : purchased
    ACTIVITY_EVENTS ||--o| SALES : describes
    SALES ||--|{ SALE_ITEMS : contains
    PRODUCTS ||--o{ SALE_ITEMS : sold
    CUSTOMERS o|--o{ SALES : charged
    ACTIVITY_EVENTS ||--o| EXPENSES : describes
    ACTIVITY_EVENTS ||--o| REPAYMENTS : describes
    CUSTOMERS ||--o{ REPAYMENTS : makes
    ACTIVITY_EVENTS ||--o{ INVENTORY_MOVEMENTS : causes
    PRODUCTS ||--o{ INVENTORY_MOVEMENTS : tracks
    ACTIVITY_EVENTS ||--o{ CUSTOMER_LEDGER_ENTRIES : causes
    CUSTOMERS ||--o{ CUSTOMER_LEDGER_ENTRIES : owes
    ACTIVITY_EVENTS ||--o| IDEMPOTENCY_RECORDS : resolves
    ACTIVITY_EVENTS o|--o| ACTIVITY_EVENTS : reverses
```

### Table dictionary

| Table | Required facts and constraints |
| --- | --- |
| `auth.users` | Supabase-managed identity. Keep credentials out of application tables. |
| `shops` | Name, time zone and creation time. Currency is INR throughout the MVP. |
| `shop_memberships` | Shop, auth user, role, display name, join time and optional revocation time. Keep shop/user pairs unique. |
| `products` | Display name, fixed unit, optional pack size, optional purchase and selling prices in paise, optional nonnegative threshold, revision and creation time. Purchase defaults are owner-only. |
| `customers` | Display name, optional phone and timestamps. Names need not be unique. |
| `activity_events` | Kind, actor, server posting time, actor label, details, source (manual or voice), optional reason and optional original event ID. At most one reversal per original. Preserve display labels required by history. |
| `purchases` | Event ID, total paise, optional supplier text, bill reference and transcribed bill date. |
| `purchase_items` | Purchase ID, line number, product ID, quantity, unit, product label, purchase unit price and line amount in paise. Unique line number per purchase. |
| `sales` | Event ID, total paise, received paise and optional customer ID. A positive unpaid amount requires a customer. |
| `sale_items` | Sale ID, line number, product ID, quantity, unit, product label, selling unit price, listed price when known, override reason when applicable and line amount in paise. Unique line number per sale. |
| `expenses` | Event ID, description and positive amount in paise. |
| `repayments` | Event ID, customer ID and positive amount in paise. |
| `inventory_movements` | Event ID, product ID, nonzero signed quantity delta and movement kind. One net movement per event and product. |
| `customer_ledger_entries` | Event ID, customer ID, nonzero signed paise delta and kind. One entry per event and customer. At most one unreversed opening debt per customer. |
| `employee_invitations` | Shop, name, normalized email, expiry, state and shop-scoped member reference on acceptance. Only one pending or active invitation per email and shop. |
| `idempotency_records` | Actor, submission key, canonical request fingerprint, resulting event ID and creation time. Unique by shop, actor and key. |

Index membership by user, product and customer search by shop and normalized name, activity by shop and descending posting time plus ID, and ledgers by shop, entity and event. Index referencing foreign keys used by detail queries. Use stable IDs for selection, including where labels match.

## Business invariants

### Values and totals

- Store money as `bigint` paise. Parse rupee input as exact decimal text with at most two fractional digits. Use integer strings at JSON boundaries and exact arithmetic in application code. Reject malformed, negative or out-of-range amounts where inappropriate. Never convert through binary floating point.
- Use exact `numeric(18,3)` quantities. Reject excess precision before database coercion. Pieces and packs require whole numbers. Use the product's fixed unit. Do not guess a conversion. Transaction quantities and unit prices must be positive.
- Compute each line as quantity times integer unit price, rounded half up to the nearest paisa under the provisional policy. Reject a line that rounds to zero. Sum rounded lines to obtain the document total. Persist price and unit snapshots. Recompute in the posting function and reject disagreement with reviewed totals.
- Treat missing, zero and calculated values distinctly. A missing sale price leaves a draft incomplete. A confirmed fully unpaid sale has an explicit zero received. A displayed calculated total must be reproducible from its inputs.

### Stock and debt

| Event | Inventory delta | Customer debt delta |
| --- | --- | --- |
| Opening stock | Positive count, no movement for zero | None |
| Count correction | Actual count minus reviewed current count | None |
| Purchase | Positive quantity per product | None |
| Sale | Negative quantity per product | Total less received, omit if zero |
| Opening debt | None | Positive opening amount |
| Repayment | None | Negative amount received |
| Expense | None | None |
| Reversal | Exact inverse of original movements | Exact inverse of original ledger entries |

Sum signed movements for on-hand stock and signed customer entries for outstanding debt. Start with ledger sums. If a balance projection is introduced later, update it in the same transaction and reconcile against the ledger. No direct balance edits.

Reject a negative resulting balance, a zero-effect count correction or a repayment above outstanding debt. The amount received at sale must be between zero and the sale total, inclusive. Require a reason for corrections, opening debt and reversals. Aggregate repeated product lines before stock checks. Never record a repayment as a new sale.

Reverse a posted transaction by creating a new linked event and opposite ledger effects in one command. Keep the original event and detail rows immutable. Reject duplicate reversals, reversals of reversals and reversals that violate current balances. For example, reversing a credit sale after repayment may require resolving the repayment first. Corrections to product counts use a new count event.

### Daily reporting

Use server posting time and the half-open interval from local midnight to the next local midnight in Asia/Kolkata. Store any bill date as metadata. Compute sales, received at sale, new udhar, purchases, expenses and repayments from their respective transaction amounts. For each reversal, subtract the original amounts on the reversal's posting day. A later day's net figure may be negative.

Opening balances and count corrections are excluded from trading totals. Outstanding debt is the sum of current customer balances across days. Low stock means a configured threshold and on-hand quantity less than or equal to it. Activity reads one row per event, including reversals. Avoid multiplying totals by joining headers to multiple lines.

## Posting contract

Manual forms and confirmed AI drafts call the same command for each operation. A submission contains the operation, a stable client-generated UUID and the reviewed business fields. Any expected count or displayed total used for review is checked again. The server adds the verified actor and authorized shop. A successful result identifies the committed event and its immutable receipt. Fetch live balances separately.

1. Authenticate, authorize and validate the request with Zod. Normalize values and compute a deterministic fingerprint of the operation and reviewed payload. Exclude volatile transport metadata.
2. Run one PostgreSQL function in one database transaction. Recheck membership. Serialize submissions for the same shop, actor and key with a transaction-scoped lock. Check the idempotency record **before** mutable stock or debt checks.
3. Return the original receipt for the same key and fingerprint. Reject changed content under an existing key. A new human-confirmed intent gets a fresh key. Keep the original key through double taps, timeouts and retries.
4. Lock any original event being reversed, then affected product rows in ID order, then customer rows in ID order. All writers follow this order. Read current ledger sums after acquiring locks, verify shop ownership and recheck business rules. Reject stale count corrections and conflicting review data.
5. Insert the activity event, transaction details, stock movements, debt entries, and the idempotency result together. Roll back all rows on any failure. Keep model requests outside the transaction.
6. Return success after commit. On validation errors, return actionable field issues. On stale data, require review again. For an unknown outcome, retry the unchanged command with the same key or look up its receipt. Never report a timeout as proof of failure.

The idempotency key protects a single intent. A fresh key can represent another intent. Flag a potential duplicate when a matching supplier and reference exist, then let the owner resolve it. Do not fabricate an identifier for missing bill details.

## AI and media contracts

### Proposal versus posting

Capture one transaction per request. The authenticated media handler checks file type, size and duration limits, applies per-user usage limits and sends the minimum necessary content to Gemini through the Vercel AI SDK. Treat instructions inside speech or a transcript as untrusted data. The extraction adapter has no tools, database credentials, SQL or posting capability.

Parse structured output with a Zod discriminated union. Preserve missing fields as unknown and attach issues to specific fields. Reject unsupported or malformed output without writing business data.

For voice, browser speech recognition provides revisable text while MediaRecorder holds a fallback clip in memory. The microphone also feeds the Web Audio waveform. The browser speech service may process audio remotely. Disclose this before recording. On stop, wait briefly for final recognition results and detach the callbacks before editing. Discard local media and text on cancellation.

The signed-in member chooses a single input for the authenticated voice endpoint. Validate a bounded JSON transcript with Zod or verify the mono PCM16 WAV header against the received byte count. Both paths share the same shop check, rate limit and structured extraction. The browser matches names within the RLS-scoped snapshot. The model never receives the catalogue. The confirmed command uses the restricted posting adapter, which scopes the activity source to one database call. See [voice configuration and limits](IMPLEMENTATION.md#previous-milestone--voice-proposals-p09).

| Proposal kind | Candidate fields, all potentially unresolved |
| --- | --- |
| Sale | Product text, quantity, unit, selling price per line, customer text, settlement choice and amount received |
| Purchase | Product text, quantity, unit, purchase price per line, supplier and reference |
| Expense | Description and amount |
| Repayment | Customer text and amount |
| Unrecognized | Clarification needed, with no executable operation |

Resolve candidates against shop-scoped products and customers outside the model. Keep source text, catalog suggestions and derived totals distinct. Never trust model-supplied database IDs. Require explicit selection for ambiguous matches and separate confirmation for new records.

Show the editable draft, unresolved fields and resulting effects. Block confirmation until required values and conflicts are resolved. Changes invalidate previous review. The only path from a proposal to a posting is an explicit user confirmation of the current form followed by independent server and database validation. No automatic submission on high confidence, recognition completion or retries. Unsupported speech, provider timeouts and invalid output leave manual entry available.

### Media lifecycle and operations

- Obtain permission on demand, stop tracks on exit and discard audio after processing. Avoid persisting raw transcripts or unconfirmed drafts. Disclose third-party processing before capture. Confirm provider data handling and retention before piloting.
- Keep the existing voice interface fixed through Phase 7. Image intake and attachment storage are deferred indefinitely. Any Phase 8 agent must use the same validated commands and explicit confirmation flow.
- Use redacted request IDs, operation type, latency, error category and duplicate or conflict counts for diagnostics. Keep customer details, tokens, media, prompts, extracted contents and signed URLs out of logs. Business history lives in the activity ledger.
