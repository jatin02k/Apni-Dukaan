# Kirana Agent product specification

**Status** — MVP requirements and proposed defaults. [Architecture](ARCHITECTURE.md) describes the target system and [Implementation](IMPLEMENTATION.md) defines delivery gates.

## Purpose and boundaries

A shopkeeper should be able to record a sale while serving a customer, check stock and answer “How much does this customer owe?” from a phone. Voice is one tap away from every main screen. Every supported transaction also has a manual form. The shopkeeper always controls what gets recorded.

The MVP needs an internet connection. It excludes offline operation, translated UI, payment collection or transfers, hardware scanners, customer accounts and full accounting. “Received” records money already received outside the app. Customers are shop-owned records with no login.

Manual entry takes priority. Existing voice support stays fixed through Phase 7. Image entry is deferred indefinitely.

## Mobile experience

| Bottom navigation | Primary actions |
| --- | --- |
| Home | Start a sale, purchase, expense or repayment. See low stock. Owners also see daily totals and manage employees. |
| Inventory | Search products, add a product, inspect movements and correct a count. |
| Voice | Center button opens recording with a visible stop and cancel control. |
| Udhar | Search customers, see balances and record repayments. |
| Activity | Find a posted entry, inspect its details or start a reversal. |

Use a warm off-white canvas, deep forest-green primary actions and muted sage highlights. Prefer compact lists, aligned rupee amounts, simple separators and restrained type. Avoid gradients, glass effects, grids of cards and generic AI dashboard decoration. Keep totals and confirmation reachable above the bottom navigation and device safe area.

Use English labels, readable contrast, visible focus, labeled controls and touch targets at least 44 CSS pixels square. Pair color with text or an icon. At 360 CSS pixels wide, users can read and edit every required field without horizontal page scrolling. Show currency in Indian rupee formatting with paise when needed.

### Shared interaction rules

- Show a loading indicator while fetching. Distinguish a verified empty state from a failed request. Offer a first action on empty screens and a retry on failure.
- Let users inspect and edit a draft. Show field-level problems and the resulting stock or credit change before posting. A specific action such as **Confirm sale** commits the reviewed entry. Cancel discards the draft.
- While submitting, disable duplicate taps. Show success only after a committed result. On a timeout, show **Status unknown**, offer a safe retry of the same submission and let the user check Activity. Resolve the original attempt before creating another.
- On connection loss, show a clear online requirement and prevent new submissions. Keep an open draft in memory while the screen remains open. Never queue a transaction for background delivery.
- If permissions are denied or extraction fails, explain the problem and offer manual entry. Missing values stay blank. Never silently create a product, choose a customer or assume a price, quantity or amount received.

## Journeys and acceptance criteria

The identifiers below connect product behavior to the [implementation phases](IMPLEMENTATION.md). Each **Pass** condition is observable in the application.

### P01 — Sign in and open a shop

An owner signs up or signs in, completes any required verification and names their shop. A returning owner opens Home directly. Offer sign-out and a recovery path for lost access. The installed PWA opens in standalone mode on supported devices.

**Pass** — A new shop starts with empty lists and zero totals. Repeating setup creates no duplicate shop. A signed-out or unrelated user cannot open the shop, even with a copied link. Sign-out clears visible shop data.

### P02 — Set up inventory and correct a count

Search by product name before adding a product. Enter a distinct name or pack size and a fixed unit. Optionally enter a selling price and reorder threshold. Explicitly choose zero starting stock or supply a counted opening quantity. Packaged units must be whole. Loose kg and litre quantities allow three decimal places.

Show on-hand stock and movement history. To correct a mismatch, enter the actual count and a reason. Review the difference against the current count before confirming. If the recorded count changed during review, refresh and ask again.

**Pass** — Opening stock of 5 and a counted quantity of 3 produce a +5 opening and a −2 correction with a reason. Neither changes sales or purchases. A unit change cannot reinterpret past movements. A missing threshold disables the alert for that product. A threshold of zero alerts at zero.

### P03 — Enter a purchase manually

From Home, choose Purchase. Select products, enter quantities and purchase prices per unit, and optionally add supplier text and a bill reference. Show line amounts, total and stock increases. Let the user add a missing product through an explicit separate action.

**Pass** — Buying 2 units at ₹10 adds 2 to stock and ₹20 to purchases once. The existing selling price stays unchanged. An invalid line prevents the whole purchase from posting. Purchases are tracked separately from operating expenses.

### P04 — Record a sale

From Home, select products and quantities, review unit selling prices and choose paid in full, fully on udhar or partly paid. Selecting paid in full sets received to the total. Fully on udhar sets it to zero. For partial payment, enter the actual amount received. Select a customer whenever a balance remains.

**Pass** — Selling 5 units at ₹15 with ₹25 received records ₹75 in sales, ₹25 received at sale and ₹50 in new udhar. Stock falls by 5. A fully paid sale needs no customer. Block overpayment and insufficient stock. Offer a separate count correction for stock errors, then require a fresh review.

### P05 — Manage udhar and repayments

Search customers by name and use optional phone details to distinguish similar names. Add a customer explicitly. Enter existing debt as a single opening balance with a reason. Reverse a mistaken opening balance before replacing it. Show the chronological ledger and outstanding amount. Select **Record repayment**, enter the amount received and review the resulting balance.

**Pass** — A ₹20 repayment against ₹50 leaves ₹30 outstanding. Another ₹30 clears it. Zero, negative or excess repayments fail. Opening debt and repayments do not increase sales or change inventory. Two similarly named customers keep independent balances.

### P06 — Record an expense

Choose Expense, describe the operating cost, enter the amount and confirm. Show the posted entry in Activity.

**Pass** — A ₹7 expense increases today's expenses by ₹7 exactly once. It has no effect on inventory, sales or customer debt. Reject zero, negative or missing amounts.

### P07 — Review the day and low stock

Home uses the shop's local calendar day. Show sales, amount received at sale, new udhar, repayments, purchases and expenses separately. Show total customer debt as a current balance across all days. Keep low-stock rows visible in-app with product name, remaining quantity and unit. Tap a row to inspect the product.

**Pass** — The P04 sale and first P05 repayment yield ₹75 sales, ₹25 received at sale, ₹50 new udhar, ₹20 repayments and ₹30 outstanding in an otherwise empty shop. A product at or below its threshold appears once and disappears when replenished above it. Midnight starts fresh daily totals and preserves balances. Do not label these figures profit or cash on hand.

### P08 — Inspect history and reverse a mistake

Search Activity by receipt, item, name, reason, description or bill reference. Combine employee, India-local date, transaction type (including udhar sales) and manual or voice source filters. Owners can see former employees. Employees see only their own entries. Open an entry to see original quantities, prices, amounts, source, actor, time and linked records. For an owner correcting a mistaken posting, show the full inverse effect, require a reason and confirm the reversal. Enter any replacement separately.

**Pass** — Both records remain visible and linked by receipt ID in owner history. Reverse sales, purchases, repayments, expenses, opening debt, nonzero opening stock and count corrections. Product and account records remain in place. A reversal affects the day it is posted. Reject a second reversal, a reversal of a reversal or one that would create negative stock or debt. Explain the conflicting later activity. Cancelling leaves history unchanged.

### P09 — Speak a transaction

Tap Voice, choose a speaking language when live transcription is available, then tap Start recording. Speak one sale, purchase, repayment or expense. Show a listening indicator, elapsed time and microphone waveform. Distinguish provisional words as they change. Stop opens transcript review. Edit the words and send the text to Gemini, or choose the original recording. If live speech recognition fails, offer audio or typed input. Manual entry remains available without microphone access.

Show the editable interpretation, any uncertain fields and the same review as manual entry. Let the user resolve matches, edit, start over or cancel. Recording stops on exit. Neither stopping nor preparing a draft saves a transaction.

**Pass** — “Ravi ko do packet chai udhar” can propose a credit sale. Multiple Ravis or tea packs require selection. An unstated price requires explicit review of a catalog suggestion or manual entry. Nothing posts until the user confirms. Unsupported requests, unclear speech and multiple transactions in one recording lead to clarification or manual entry.

### P10 — Manage employees

An owner opens **Home → Manage employees**, enters the employee’s name and email and confirms the invitation. Share the sign-in link directly. The employee creates or signs into an individual account, verifies the invited email and chooses **Join shop** on onboarding. Pending invitations expire after seven days. Cancel before reissuing. An owner can revoke membership and re-invite later.

| Capability | Owner | Employee |
| --- | --- | --- |
| Sales, purchases, expenses, repayments, credit, products, customers, opening balances and counts | Yes | Yes |
| Current product stock and individual customer balances | Yes | Yes |
| Activity and ledger details | Shop-wide | Own entries |
| Daily financial totals, employee management and reversals | Yes | No |

**Pass** — An invitation cannot be accepted by another email, after cancellation or after expiration. An active account belongs to one shop. Revocation blocks subsequent reads and submissions, including voice, and leaves attribution intact. Rejoining requires a new invitation. Owners can find historical employee entries after revocation.

### P11 — Edit a product

Choose **Inventory → Edit product**. Review changes to the name, selling price and low-stock threshold. Preserve the unit. Use Adjust stock for a physical count and Purchase for incoming purchases.

**Pass** — The audit entry records previous and new settings. Earlier quantities, prices and product labels stay unchanged. A concurrent edit requires fresh review.

## Assumptions and decision register

These are working defaults for planning. Revisit each before its listed phase. Record the outcome here and update the affected architecture and tests.

| Decision | Provisional default | Resolve by |
| --- | --- | --- |
| Sign-in and recovery | Supabase email/password with email recovery. Check suitability for pilot owners. | Phase 1 |
| Shop access | One owner per shop and one active shop per user. Named employees join by verified email. No shop switching. | Phase 5 |
| Language and business day | English UI, INR, Asia/Kolkata, server posting time. No backdating from bill dates. | Phase 1 |
| Quantities and shortages | Whole pieces or packs, kg and litres to three decimals. No automatic pack conversions or negative stock. | Phase 2 |
| Rounding | Round each exact line amount half up to one paisa, then sum. Confirm against representative receipts. | Phase 3 |
| Purchase scope | Capture purchase value and optional supplier text. Defer supplier balances, separate tax computation, discounts and returns. Decide how pilot shops will handle such bills. | Phase 3 |
| Credit | Allow opening balances, full and partial credit sales and repayments against the customer balance. No invoice allocation or advances. | Phase 4 |
| Corrections and reports | Full linked reversals on posting day. Keep the existing low-stock view. Decide report and notification scope separately. | Phase 6 |
| Voice and model quality | Target Hindi, Hinglish and English speech. Select a Gemini model, supported devices, evaluation set, quality targets, latency and cost limits using pilot evidence. | Phase 9 |
| Media and privacy | Discard audio after processing. Confirm speech provider handling before piloting. Image uploads are deferred indefinitely. | Phase 7 |
