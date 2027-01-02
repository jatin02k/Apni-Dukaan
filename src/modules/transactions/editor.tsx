"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useEffect, useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { Details } from "@/modules/shop/ui";
import type { VoiceDraft } from "../voice/resolve";
import { customerBalance, post } from "./actions";
import { SaleCounter } from "./sale-counter";
import {
  sizeLocked,
  sizeUnits,
  amount,
  rupees,
  stockLabel,
  paise,
  type Product,
  type Kind,
  type Snapshot,
} from "./domain";
import {
  customerLabel,
  emptyLine,
  newDraft,
  priceInput,
  readLine,
  review,
  type Draft,
  type Review,
  type Start,
} from "./review";

const names: Record<Kind, string> = {
  invite: "invitation",
  cancel_invite: "cancellation",
  revoke_employee: "revocation",
  reversal: "reversal",
  opening_debt: "opening udhar",
  edit_product: "product changes",
  purchase: "purchase",
  sale: "sale",
  expense: "expense",
  repayment: "repayment",
  adjustment: "stock adjustment",
  product: "product",
  customer: "customer",
};

function options<T extends { id: string }>(
  items: T[],
  matches: string[] | undefined,
  label: (item: T) => string,
) {
  const option = (item: T) => (
    <option key={item.id} value={item.id}>
      {label(item)}
    </option>
  );
  if (!matches?.length) return items.map(option);
  const ids = new Set(matches);
  return (
    <>
      <optgroup label="Possible matches">{items.filter((i) => ids.has(i.id)).map(option)}</optgroup>
      {items.filter((i) => !ids.has(i.id)).map(option)}
    </>
  );
}

function differs(input: string, p?: Product) {
  try {
    return !!p?.price && paise(input) !== p.price;
  } catch {
    return false;
  }
}

function OrderLines({
  draft,
  manual,
  shop,
  change,
}: {
  draft: Draft;
  manual: boolean;
  shop: Snapshot;
  change: (value: Draft) => void;
}) {
  const { lines } = draft;
  const sale = draft.kind === "sale";
  return (
    <>
      {lines.map((line, i) => {
        const product = shop.products.find((p) => p.id === line.product);
        function update(fields: Partial<typeof line>) {
          change({
            ...draft,
            lines: lines.map((v, index) => (index === i ? { ...v, ...fields } : v)),
          });
        }
        function pick(p?: Product) {
          const keep =
            !line.product && line.candidates && (!line.spokenUnit || line.spokenUnit === p?.unit);
          update({
            product: p?.id ?? "",
            listedPrice: p?.price ?? undefined,
            overrideReason: "",
            packSize: p?.packSize ?? null,
            price: manual ? priceInput(sale ? p?.price : p?.purchasePrice) : keep ? line.price : "",
            quantity: keep ? line.quantity : "",
          });
        }
        let subtotal;
        try {
          subtotal = rupees(String(amount(readLine(line, shop))));
        } catch {
          /* Incomplete line */
        }
        return (
          <fieldset key={i} className="space-y-3 border-b pb-3">
            <legend className="pb-1 text-sm font-bold text-primary">Item {i + 1}</legend>
            <label>
              Product
              <select
                required
                value={line.product}
                onChange={(e) => pick(shop.products.find((p) => p.id === e.target.value))}
              >
                <option value="">Choose product</option>
                {options(
                  shop.products,
                  line.candidates,
                  (p) => p.name + " · " + stockLabel(p.stock, p.unit) + " left",
                )}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label>
                Quantity {product?.unit}
                <input
                  required
                  inputMode="decimal"
                  pattern={
                    product?.unit === "piece" || product?.unit === "pack"
                      ? "[0-9]+"
                      : "[0-9]+([.][0-9]{1,3})?"
                  }
                  title="Whole pieces or packs, or up to three decimals for loose goods"
                  value={line.quantity}
                  maxLength={19}
                  onChange={(e) => update({ quantity: e.target.value })}
                />
              </label>
              <label>
                {sale ? "Sell" : "Buy"} price ₹ / unit
                <input
                  required
                  inputMode="decimal"
                  pattern="[0-9]+([.][0-9]{1,2})?"
                  title="Rupees with up to two decimal places"
                  readOnly={sale && !shop.totals}
                  value={line.price}
                  maxLength={20}
                  onChange={(e) => update({ price: e.target.value })}
                />
              </label>
            </div>
            {sale && product && !product.price && (
              <p className="hint">The owner must set a selling price first.</p>
            )}
            {sale && product?.price && (!manual || differs(line.price, product)) && (
              <button
                className="text-action"
                type="button"
                onClick={() => {
                  update({
                    price: priceInput(product.price),
                    listedPrice: product.price!,
                    overrideReason: "",
                  });
                }}
              >
                Use selling price {rupees(product.price)}
              </button>
            )}
            <div className="flex items-center justify-between text-sm">
              <output>{subtotal && "Line total " + subtotal}</output>
              {lines.length > 1 && (
                <button
                  type="button"
                  className="text-action"
                  onClick={() => change({ ...draft, lines: lines.filter((_, j) => i !== j) })}
                >
                  Remove item {i + 1}
                </button>
              )}
            </div>
            {sale && shop.totals && differs(line.price, product) && (
              <label>
                Reason for one-off price
                <input
                  required
                  maxLength={240}
                  value={line.overrideReason ?? ""}
                  onChange={(e) => update({ overrideReason: e.target.value })}
                />
              </label>
            )}
          </fieldset>
        );
      })}
      {lines.length < 100 && (
        <button
          className="text-action"
          type="button"
          onClick={() => change({ ...draft, lines: [...lines, emptyLine] })}
        >
          + Add item
        </button>
      )}
    </>
  );
}

function CustomerPicker({
  draft,
  shop,
  change,
  add,
}: {
  draft: Draft;
  shop: Snapshot;
  change: (value: Draft) => void;
  add: () => void;
}) {
  const customer = shop.customers.find((c) => c.id === draft.fields.customer);
  return (
    <>
      <label>
        Customer
        <select
          required
          value={draft.fields.customer ?? ""}
          onChange={(e) => change({ ...draft, fields: { ...draft.fields, customer: e.target.value } })}
        >
          <option value="">Choose customer</option>
          {options(shop.customers, draft.customerCandidates, customerLabel)}
        </select>
      </label>
      {customer && (
        <p className="hint">Outstanding {customer.balance === null ? "—" : rupees(customer.balance)}</p>
      )}
      {draft.kind === "sale" && (
        <button type="button" className="text-action" onClick={() => add()}>
          + Add customer
        </button>
      )}
    </>
  );
}

function Fields({
  draft,
  manual,
  shop,
  change,
  add,
}: {
  draft: Draft;
  manual: boolean;
  shop: Snapshot;
  change: (value: Draft) => void;
  add: (kind: "customer" | "product") => void;
}) {
  const { kind, fields: f } = draft;
  const set = (key: string, value: string) => change({ ...draft, fields: { ...f, [key]: value } });
  function field(key: string, name: string, decimal = false, optional = false) {
    return (
      <label>
        {name}
        {optional && " (optional)"}
        <input
          value={f[key] ?? ""}
          required={!optional}
          maxLength={
            decimal ? 20 : key === "phone" ? 24 : ["reason", "description"].includes(key) ? 240 : 120
          }
          inputMode={decimal ? "decimal" : key === "phone" ? "tel" : "text"}
          onChange={(e) => set(key, e.target.value)}
        />
      </label>
    );
  }
  const product = shop.products.find((p) => p.id === f.product);
  const customer = shop.customers.find((c) => c.id === f.customer);
  return (
    <div className="entry-fields">
      {kind === "invite" && (
        <>
          {field("name", "Employee name")}
          <label>
            Employee email
            <input
              type="email"
              required
              maxLength={254}
              value={f.email ?? ""}
              onChange={(e) => set("email", e.target.value)}
            />
          </label>
          <p className="hint">
            Share your shop’s sign-in page directly. No invitation email is sent. They must sign in with
            this verified address and choose Join shop within 7 days.
          </p>
        </>
      )}
      {kind === "reversal" && (
        <>
          <p className="hint">
            This will offset the entire transaction today. The original stays in Activity.
          </p>
          {field("reason", "Reason for reversal")}
        </>
      )}
      {kind === "opening_debt" && customer && (
        <>
          <p className="hint">
            {customerLabel(customer)} · Outstanding{" "}
            {customer.balance === null ? "—" : rupees(customer.balance)}
          </p>
          {field("opening", "Opening udhar ₹", true)}
          {field("reason", "Reason for opening udhar")}
        </>
      )}
      {(kind === "product" || kind === "edit_product") && (
        <>
          {field("name", "Product name")}
          {kind === "product" && (
            <div className="grid grid-cols-2 gap-3">
              <label>
                Unit
                <select required value={f.unit ?? ""} onChange={(e) => set("unit", e.target.value)}>
                  <option value="">Choose unit</option>
                  <option value="piece">Piece</option>
                  <option value="pack">Pack or bag</option>
                  <option value="kg">Loose kg</option>
                  <option value="litre">Loose litre</option>
                </select>
              </label>
              {field("count", "Opening stock", true)}
            </div>
          )}
          {(product?.unit ?? f.unit) === "pack" && (
            <>
              <fieldset
                disabled={!!product && sizeLocked(product)}
                className="grid min-w-0 grid-cols-[1fr_6rem] gap-3"
              >
                {field("size", "Pack size", true, true)}
                <label>
                  Measure
                  <select value={f.sizeUnit || "kg"} onChange={(e) => set("sizeUnit", e.target.value)}>
                    {sizeUnits.map((u) => (
                      <option key={u}>{u}</option>
                    ))}
                  </select>
                </label>
              </fieldset>
              <p className="text-sm text-muted-foreground">
                {product && sizeLocked(product)
                  ? "Size is fixed after the first movement. Add other sizes separately."
                  : "Count and price whole packs or bags. Add loose stock separately."}
              </p>
            </>
          )}
          <div className="grid grid-cols-2 gap-3">
            {field("purchasePrice", "Purchase price ₹", true, true)}
            {field("price", "Selling price ₹", true, true)}
          </div>
          {field("threshold", "Low stock at", true, true)}
        </>
      )}
      {kind === "customer" && (
        <>
          {field("name", "Customer name")}
          {field("phone", "Phone", false, true)}
          {shop.totals && field("opening", "Opening udhar ₹", true, true)}
          {f.opening && field("reason", "Reason for opening udhar")}
        </>
      )}
      {kind === "adjustment" && product && (
        <>
          <p className="hint">
            {product.name} · {stockLabel(product.stock, product.unit)} recorded
          </p>
          {field("count", "Actual count (" + product.unit + ")", true)}
          {field("reason", "Reason for adjustment")}
        </>
      )}
      {(kind === "purchase" || kind === "sale") && (
        <>
          <OrderLines manual={manual} draft={draft} shop={shop} change={change} />
          {shop.totals && (
            <button type="button" className="text-action" onClick={() => add("product")}>
              + Add product
            </button>
          )}
          {kind === "purchase" ? (
            <>
              {field("supplier", "Supplier", false, true)}
              {field("reference", "Bill reference", false, true)}
            </>
          ) : (
            <label>
              Payment
              <select
                required
                value={f.settlement ?? ""}
                onChange={(e) => set("settlement", e.target.value)}
              >
                <option value="">Choose payment</option>
                <option value="paid">Paid in full</option>
                <option value="partial">Partly paid</option>
                <option value="credit">Fully on udhar</option>
              </select>
            </label>
          )}
          {kind === "sale" &&
            f.settlement === "partial" &&
            field("received", "Amount received ₹", true)}
        </>
      )}
      {(kind === "repayment" || (kind === "sale" && ["partial", "credit"].includes(f.settlement))) && (
        <CustomerPicker draft={draft} shop={shop} change={change} add={() => add("customer")} />
      )}
      {kind === "expense" && field("description", "Description")}
      {(kind === "expense" || kind === "repayment") && field("amount", "Amount ₹", true)}
    </div>
  );
}

export function Editor({
  start,
  shop,
  close,
  saved,
  voice,
  restart,
}: {
  start: Start;
  shop: Snapshot;
  close: () => void;
  saved: (message: string) => void;
  voice?: VoiceDraft;
  restart?: () => void;
}) {
  const [draft, setDraft] = useState(() => voice?.draft ?? newDraft(start, shop));
  const [selected, setSelected] = useState<{ id: string; balance: string | null }>();
  const customerId = draft.fields.customer;
  const account = shop.customers.find((c) => c.id === customerId);
  const needsBalance = account?.balance === null;
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!needsBalance) return;
    let current = true;
    customerBalance(shop.shop, customerId)
      .catch(() => null)
      .then((balance) => {
        if (current) setSelected({ id: customerId, balance });
      });
    return () => {
      current = false;
    };
  }, [shop.shop, customerId, needsBalance, retry]);
  const context =
    needsBalance && selected?.id === customerId
      ? {
          ...shop,
          customers: shop.customers.map((c) =>
            c.id === customerId ? { ...c, balance: selected.balance } : c,
          ),
        }
      : shop;
  const [parent, setParent] = useState<Draft>();
  const [intent, setIntent] = useState<Review & { key: string }>();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [duplicate, setDuplicate] = useState(false);
  const [pending, transition] = useTransition();
  const lock = useRef(false);
  const popup = useRef<HTMLDivElement>(null);
  const name = names[draft.kind];
  const accessChange = draft.kind === "cancel_invite" || draft.kind === "revoke_employee";
  const employee = shop.team?.find((i) => i.id === draft.fields.invite);
  const focusTitle = () =>
    requestAnimationFrame(() => {
      popup.current?.scrollTo(0, 0);
      popup.current?.focus();
    });
  function edit() {
    setIntent(undefined);
    setError("");
    setNotice("");
    setDuplicate(false);
    focusTitle();
  }
  function cancel() {
    if (pending || lock.current || unknown) return;
    if (parent) {
      setDraft(parent);
      setParent(undefined);
      edit();
    } else close();
  }
  const counter = draft.kind === "sale" && !voice && !intent;
  function change(value: Draft) {
    setDraft(value);
    setNotice("");
    setError("");
    setDuplicate(false);
  }
  function add(kind: "product" | "customer") {
    setParent(draft);
    setDraft(newDraft({ kind }));
    edit();
  }
  function confirm(entry = intent) {
    if (!entry || lock.current || pending) return;
    if (!navigator.onLine) {
      setError("Connect to the internet to save.");
      return;
    }
    lock.current = true;
    transition(async () => {
      const result = await post({
        shop: shop.shop,
        key: entry.key,
        body: entry.body,
        source: voice && !parent ? "voice" : "manual",
        confirmed: true,
      }).catch(() => ({
        status: "unknown" as const,
      }));
      lock.current = false;
      if (result.status === "saved") {
        setUnknown(false);
        const message =
          name[0].toUpperCase() + name.slice(1) + " saved · " + result.receipt.slice(0, 8);
        if (parent) {
          setDraft(parent);
          setParent(undefined);
          edit();
          setNotice(message + ". Select it below.");
        } else saved(message);
      } else if (result.status === "unknown") {
        setIntent(entry);
        setUnknown(true);
        setError("Status unknown. Retry this same entry safely or check Activity.");
      } else if (result.status === "unavailable") {
        // A failed connection on retry says nothing about the first attempt.
        setError(unknown ? "Status unknown. " + result.message : result.message);
      } else {
        setUnknown(false);
        edit();
        setRetry((r) => r + 1);
        setError(result.message);
        setDuplicate(!!result.duplicate);
      }
    });
  }
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-[#122d23]/40" />
        <Dialog.Popup
          ref={popup}
          className={counter ? "sheet counter-sheet wrap-anywhere" : "sheet wrap-anywhere"}
          tabIndex={-1}
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <Dialog.Title className="text-xl font-bold">
              {intent
                ? "Review"
                : voice && !parent
                  ? "Voice draft ·"
                  : accessChange
                    ? "Access ·"
                    : draft.kind === "edit_product"
                      ? "Edit"
                      : "New"}{" "}
              {name}
            </Dialog.Title>
            {!unknown && (
              <Dialog.Close className="icon-button" disabled={pending} aria-label="Close">
                <X />
              </Dialog.Close>
            )}
          </div>
          {voice && !parent && !intent && (
            <div className="hint mb-3">
              <p className="font-semibold">Check what you said before saving.</p>
              <ul className="list-disc pl-4">
                {voice.questions.map((q, i) => (
                  <li key={i}>{q}</li>
                ))}
              </ul>
              <button className="text-action" onClick={restart}>
                Start over
              </button>
            </div>
          )}
          {notice && (
            <p className="hint mb-3" role="status">
              {notice}
            </p>
          )}
          {counter ? (
            <SaleCounter
              shop={context}
              draft={draft}
              change={change}
              pending={pending}
              error={error}
              addProduct={() => add("product")}
              customerPicker={
                <>
                  <CustomerPicker
                    draft={draft}
                    shop={context}
                    change={change}
                    add={() => add("customer")}
                  />
                  {needsBalance &&
                    (selected?.id !== customerId ? (
                      <p role="status">Checking balance…</p>
                    ) : (
                      selected.balance === null && (
                        <button
                          type="button"
                          className="text-action"
                          onClick={() => setRetry((r) => r + 1)}
                        >
                          Retry balance lookup
                        </button>
                      )
                    ))}
                </>
              }
              confirm={() => {
                try {
                  confirm({ ...review(draft, context), key: crypto.randomUUID() });
                } catch (error) {
                  setError((error as Error).message);
                }
              }}
            />
          ) : intent ? (
            <Details rows={intent.rows} />
          ) : (
            <form
              id="entry"
              onSubmit={(e) => {
                e.preventDefault();
                if (lock.current) return;
                try {
                  const checked = review(draft, context);
                  if (duplicate && checked.body.kind === "purchase") {
                    checked.body.allowDuplicate = true;
                    checked.rows.push(["Matching bill", "Save as separate purchase"]);
                  }
                  setIntent({ ...checked, key: crypto.randomUUID() });
                  setError("");
                  focusTitle();
                } catch (error) {
                  setError((error as Error).message);
                }
              }}
            >
              {accessChange && (
                <p className="hint">
                  {draft.kind === "cancel_invite"
                    ? "Cancel the invitation for"
                    : "Remove shop access for"}{" "}
                  {employee?.name} ({employee?.email})? History will be preserved.
                </p>
              )}
              {needsBalance && selected?.id === customerId && selected.balance === null && (
                <button type="button" className="text-action" onClick={() => setRetry((r) => r + 1)}>
                  Retry balance lookup
                </button>
              )}
              <fieldset className="min-w-0" disabled={pending}>
                <Fields
                  manual={!voice || !!parent}
                  draft={draft}
                  shop={context}
                  change={change}
                  add={add}
                />
              </fieldset>
            </form>
          )}
          {!counter && error && (
            <p role="alert" className="mt-3 text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          {unknown && (
            <a href="/activity" target="_blank" rel="noopener" className="text-action">
              Check Activity in a new tab
            </a>
          )}
          {!counter && (
            <div className="mt-5 flex gap-3">
              {!unknown && (
                <button className="text-action" disabled={pending} onClick={intent ? edit : cancel}>
                  {intent ? "Edit" : "Cancel"}
                </button>
              )}
              {intent ? (
                <button className="save-entry flex-1" disabled={pending} onClick={() => confirm()}>
                  {pending ? "Saving…" : unknown ? "Retry same entry" : "Confirm " + name}
                </button>
              ) : (
                <button type="submit" form="entry" className="save-entry flex-1">
                  {duplicate ? "Review as separate purchase" : "Review " + name}
                </button>
              )}
            </div>
          )}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
