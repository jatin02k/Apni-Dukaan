import { Minus, Plus, Trash2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { SearchBox } from "@/modules/shop/ui";
import { decimal, milli, rupees, stockLabel, type Product, type Snapshot } from "./domain";
import { newDraft, priceInput, type Draft } from "./review";
import { addItem, basket, productList, step } from "./counter";

type Props = {
  shop: Snapshot;
  draft: Draft;
  change: (value: Draft) => void;
  addProduct: () => void;
  customerPicker: ReactNode;
  pending: boolean;
  confirm: () => void;
  error: string;
};

function Catalogue({
  shop,
  draft,
  change,
  addProduct,
}: Pick<Props, "shop" | "draft" | "change" | "addProduct">) {
  const [query, setQuery] = useState("");
  const { frequent, all } = productList(shop.products, query);
  function item(p: Product) {
    const picked = draft.lines.some((l) => l.product === p.id);
    const unavailable = !p.price || milli(p.stock) <= BigInt(0);
    return (
      <button
        key={p.id}
        type="button"
        disabled={unavailable || (!picked && draft.lines.length === 100)}
        className="counter-product"
        data-picked={picked}
        onClick={() => {
          change({ ...draft, lines: addItem(draft.lines, p) });
          setQuery("");
        }}
      >
        <span className="min-w-0 flex-1">
          <strong className="block">{p.name}</strong>
          <small className="text-muted-foreground">
            {milli(p.stock) > BigInt(0) ? stockLabel(p.stock, p.unit) + " left" : "Out of stock"}
          </small>
        </span>
        <span className="max-w-[40%] text-right font-semibold">
          {p.price ? rupees(p.price) : "No price"}
        </span>
        {!unavailable && <Plus size={18} aria-hidden />}
      </button>
    );
  }
  return (
    <section aria-label="Choose products" className="min-w-0">
      <SearchBox label="Search products" query={query} onChange={setQuery} />
      <div className="counter-products">
        {!!frequent.length && (
          <>
            <h3>Frequently sold</h3>
            {frequent.map(item)}
          </>
        )}
        {!!all.length && (
          <>
            <h3>{query.trim() ? "Search results" : frequent.length ? "Other products" : "Products"}</h3>
            {all.map(item)}
          </>
        )}
        {!frequent.length && !all.length && (
          <p className="py-3 text-sm">
            {shop.products.length ? "No matching products" : "No products yet"}
          </p>
        )}
        {shop.totals && (
          <button type="button" onClick={addProduct} className="text-action">
            + Add product
          </button>
        )}
      </div>
    </section>
  );
}

export function SaleCounter(props: Props) {
  const { shop, draft, change, customerPicker, confirm, pending, error } = props;
  const { lines, fields } = draft;
  const { items, total, debt, balance } = basket(draft, shop);
  const [editing, setEditing] = useState<string>();
  const update = (patch: Record<string, string>) =>
    change({ ...draft, fields: { ...fields, ...patch } });
  const credit = fields.settlement === "partial" || fields.settlement === "credit";
  return (
    <fieldset className="counter-grid" disabled={pending}>
      <Catalogue {...props} />
      <section aria-label="Basket" className="min-w-0">
        <h3>Basket {lines.length ? "· " + lines.length : ""}</h3>
        {!lines.length && (
          <p className="py-3 text-sm text-muted-foreground">Tap a product to add it here.</p>
        )}
        {lines.map((line, i) => {
          const p = shop.products.find((p) => p.id === line.product)!;
          const whole = p.unit === "piece" || p.unit === "pack";
          const item = items[i];
          const patch = (value: Partial<typeof line>) =>
            change({ ...draft, lines: lines.map((l, j) => (i === j ? { ...l, ...value } : l)) });
          const different = item
            ? item.price !== line.listedPrice
            : line.price !== priceInput(line.listedPrice);
          const price = line.listedPrice ? rupees(line.listedPrice) + " / " + p.unit : "";
          return (
            <div key={p.id} className="border-b pb-2">
              <div className="flex items-center gap-2">
                <strong className="mr-auto">{p.name}</strong>
                <strong>{item ? rupees(String(item.subtotal)) : "—"}</strong>
                <button
                  className="icon-button"
                  type="button"
                  aria-label={"Remove " + p.name}
                  onClick={() => {
                    change(
                      lines.length === 1
                        ? newDraft({ kind: "sale" })
                        : { ...draft, lines: lines.filter((_, j) => i !== j) },
                    );
                    if (editing === p.id) setEditing(undefined);
                  }}
                >
                  <Trash2 size={17} />
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex rounded-xl border">
                  <button
                    type="button"
                    className="icon-button"
                    disabled={step(line.quantity, -1) === line.quantity}
                    aria-label={"Decrease " + p.name}
                    onClick={() => patch({ quantity: step(line.quantity, -1) })}
                  >
                    <Minus size={17} />
                  </button>
                  <input
                    aria-label={"Quantity " + p.name + " in " + p.unit}
                    className="min-h-11 w-20 border-x bg-background text-center font-semibold"
                    onFocus={(e) => e.target.select()}
                    inputMode={whole ? "numeric" : "decimal"}
                    maxLength={19}
                    value={line.quantity}
                    placeholder={p.unit}
                    onChange={(e) => patch({ quantity: e.target.value })}
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label={"Increase " + p.name}
                    onClick={() => patch({ quantity: step(line.quantity, 1) })}
                  >
                    <Plus size={17} />
                  </button>
                </div>
                {shop.totals ? (
                  <button
                    type="button"
                    className="text-action underline"
                    aria-label={"Change price for " + p.name + " · " + price}
                    onClick={() => setEditing(p.id)}
                  >
                    {price}
                  </button>
                ) : (
                  <span className="text-sm">{price}</span>
                )}
              </div>
              <p
                className={
                  "mt-1 text-xs " +
                  (item && item.left < 0 ? "text-destructive" : "text-muted-foreground")
                }
              >
                {item
                  ? item.left < 0
                    ? "Insufficient stock · " + stockLabel(p.stock, p.unit) + " available"
                    : stockLabel(decimal(item.left), p.unit) + " after sale"
                  : "Enter quantity in " + p.unit + " and check price"}
              </p>
              {shop.totals && (editing === p.id || different) && (
                <div className="entry-fields mt-2">
                  <div className="flex items-end gap-3">
                    <label className="flex-1">
                      Sell price ₹ / {p.unit}
                      <input
                        inputMode="decimal"
                        maxLength={20}
                        value={line.price}
                        onChange={(e) => patch({ price: e.target.value })}
                      />
                    </label>
                    <button
                      type="button"
                      className="text-action"
                      onClick={() => {
                        patch({ price: priceInput(line.listedPrice), overrideReason: "" });
                        setEditing(undefined);
                      }}
                    >
                      Use list price
                    </button>
                  </div>
                  {different && (
                    <label>
                      Reason for one-off price
                      <input
                        required
                        maxLength={240}
                        value={line.overrideReason ?? ""}
                        onChange={(e) => patch({ overrideReason: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              )}
            </div>
          );
        })}
        {!!lines.length && (
          <>
            <div
              role="group"
              aria-label="Payment"
              className="my-3 grid grid-cols-3 gap-1 rounded-xl bg-secondary p-1"
            >
              {(
                [
                  ["paid", "Paid in full"],
                  ["partial", "Partly paid"],
                  ["credit", "Udhar"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className="min-h-11 rounded-lg text-sm font-semibold text-primary aria-pressed:bg-primary aria-pressed:text-white"
                  aria-pressed={fields.settlement === value}
                  onClick={() =>
                    update({
                      settlement: value,
                      ...(value === "paid" ? { customer: "" } : {}),
                      ...(value !== "partial" ? { received: "" } : {}),
                    })
                  }
                >
                  {label}
                </button>
              ))}
            </div>
            {credit && (
              <div className="entry-fields">
                {fields.settlement === "partial" && (
                  <label>
                    Amount received ₹
                    <input
                      inputMode="decimal"
                      maxLength={20}
                      value={fields.received ?? ""}
                      onChange={(e) => update({ received: e.target.value })}
                    />
                  </label>
                )}
                {customerPicker}
                {debt !== null && (
                  <p className="text-sm font-semibold">
                    New udhar {rupees(String(debt))}
                    {balance !== null && " · Balance " + rupees(String(balance))}
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>
      <footer className="counter-footer">
        {error && (
          <p role="alert" className="mb-2 text-sm font-medium text-destructive">
            {error}
          </p>
        )}
        <div className="flex items-center justify-between gap-3">
          <div aria-live="polite" className="min-w-0 text-sm text-muted-foreground">
            Total
            <strong className="block text-xl text-foreground">
              {total === null ? "—" : rupees(String(total))}
            </strong>
          </div>
          <button
            type="button"
            className="save-entry min-w-36"
            disabled={pending || !lines.length || !fields.settlement}
            onClick={confirm}
          >
            {pending ? "Saving…" : "Confirm sale"}
          </button>
        </div>
      </footer>
    </fieldset>
  );
}
