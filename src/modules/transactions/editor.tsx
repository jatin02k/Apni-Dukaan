"use client";

import { Dialog } from "@base-ui/react/dialog";
import { useRef, useState, useTransition } from "react";
import { X } from "lucide-react";
import { Details } from "@/modules/shop/ui";
import type { VoiceDraft } from "../voice/resolve";
import { post } from "./actions";
import { amount, rupees, stockLabel, type Kind, type Snapshot } from "./domain";
import {
  customerLabel,
  emptyLine,
  newDraft,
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

function OrderLines({
  draft,
  shop,
  change,
}: {
  draft: Draft;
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
          change({ ...draft, lines: lines.map((v, index) => (index === i ? { ...v, ...fields } : v)) });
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
                onChange={(e) => {
                  const id = e.target.value;
                  const unit = shop.products.find((p) => p.id === id)?.unit;
                  const keep =
                    !line.product && line.candidates && (!line.spokenUnit || line.spokenUnit === unit);
                  update(keep ? { product: id } : { product: id, price: "", quantity: "" });
                }}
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
                  value={line.price}
                  maxLength={20}
                  onChange={(e) => update({ price: e.target.value })}
                />
              </label>
            </div>
            {sale && product?.price && (
              <button
                className="text-action"
                type="button"
                onClick={() => {
                  const value = product.price!.padStart(3, "0");
                  update({ price: value.slice(0, -2) + "." + value.slice(-2) });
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

function Fields({
  draft,
  shop,
  change,
  add,
}: {
  draft: Draft;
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
            {customerLabel(customer)} · Outstanding {rupees(customer.balance)}
          </p>
          {field("opening", "Opening udhar ₹", true)}
          {field("reason", "Reason for opening udhar")}
        </>
      )}
      {(kind === "product" || kind === "edit_product") && (
        <>
          {field("name", "Product name and pack size")}
          {kind === "product" && (
            <>
              <label>
                Unit
                <select required value={f.unit ?? ""} onChange={(e) => set("unit", e.target.value)}>
                  <option value="">Choose unit</option>
                  {["piece", "pack", "kg", "litre"].map((u) => (
                    <option key={u}>{u}</option>
                  ))}
                </select>
              </label>
              {field("count", "Opening stock", true)}
            </>
          )}
          {field("price", "Selling price ₹", true, true)}
          {field("threshold", "Low stock at", true, true)}
        </>
      )}
      {kind === "customer" && (
        <>
          {field("name", "Customer name")}
          {field("phone", "Phone", false, true)}
          {field("opening", "Opening udhar ₹", true, true)}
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
          <OrderLines draft={draft} shop={shop} change={change} />
          <button type="button" className="text-action" onClick={() => add("product")}>
            + Add product
          </button>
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
          {kind === "sale" && f.settlement === "partial" && field("received", "Amount received ₹", true)}
        </>
      )}
      {(kind === "repayment" || (kind === "sale" && ["partial", "credit"].includes(f.settlement))) && (
        <>
          <label>
            Customer
            <select required value={f.customer ?? ""} onChange={(e) => set("customer", e.target.value)}>
              <option value="">Choose customer</option>
              {options(shop.customers, draft.customerCandidates, customerLabel)}
            </select>
          </label>
          {customer && <p className="hint">Outstanding {rupees(customer.balance)}</p>}
          {kind === "sale" && (
            <button type="button" className="text-action" onClick={() => add("customer")}>
              + Add customer
            </button>
          )}
        </>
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
  function confirm() {
    if (!intent || lock.current) return;
    if (!navigator.onLine) {
      setError("Connect to the internet to save.");
      return;
    }
    lock.current = true;
    transition(async () => {
      const result = await post({
        shop: shop.shop,
        key: intent.key,
        body: intent.body,
        source: voice && !parent ? "voice" : "manual",
        confirmed: true,
      }).catch(() => ({
        status: "unknown" as const,
      }));
      lock.current = false;
      if (result.status === "saved") {
        setUnknown(false);
        const message = name[0].toUpperCase() + name.slice(1) + " saved · " + result.receipt.slice(0, 8);
        if (parent) {
          setDraft(parent);
          setParent(undefined);
          edit();
          setNotice(message + ". Select it below.");
        } else saved(message);
      } else if (result.status === "unknown") {
        setUnknown(true);
        setError("Status unknown. Retry this same entry safely or check Activity.");
      } else {
        setUnknown(false);
        edit();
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
        <Dialog.Popup ref={popup} className="sheet wrap-anywhere" tabIndex={-1}>
          <div className="mb-4 flex items-center justify-between gap-2">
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
          {intent ? (
            <Details rows={intent.rows} />
          ) : (
            <form
              id="entry"
              onSubmit={(e) => {
                e.preventDefault();
                try {
                  const checked = review(draft, shop);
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
              <Fields
                draft={draft}
                shop={shop}
                change={(value) => {
                  setDraft(value);
                  setNotice("");
                  setError("");
                  setDuplicate(false);
                }}
                add={(kind) => {
                  setParent(draft);
                  setDraft(newDraft({ kind }));
                  edit();
                }}
              />
            </form>
          )}
          {error && (
            <p role="alert" className="mt-3 text-sm font-medium text-destructive">
              {error}
            </p>
          )}
          {unknown && (
            <a href="/activity" target="_blank" rel="noopener" className="text-action">
              Check Activity in a new tab
            </a>
          )}
          <div className="mt-5 flex gap-3">
            {!unknown && (
              <button className="text-action" disabled={pending} onClick={intent ? edit : cancel}>
                {intent ? "Edit" : "Cancel"}
              </button>
            )}
            {intent ? (
              <button className="save-entry flex-1" disabled={pending} onClick={confirm}>
                {pending ? "Saving…" : unknown ? "Retry same entry" : "Confirm " + name}
              </button>
            ) : (
              <button type="submit" form="entry" className="save-entry flex-1">
                {duplicate ? "Review as separate purchase" : "Review " + name}
              </button>
            )}
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
