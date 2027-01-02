"use client";

import { Dialog } from "@base-ui/react/dialog";
import { reversible } from "./review";
import { useState, useTransition } from "react";
import { ChevronRight, ReceiptText } from "lucide-react";
import { Details, Sheet } from "@/modules/shop/ui";
import { history } from "./actions";
import { rupees, stockLabel, type Entry, type Snapshot, type ActivityQuery } from "./domain";

const titles: Record<string, string> = {
  shop_created: "Shop created",
  employee_invited: "Employee invited",
  employee_joined: "Employee joined",
  invitation_cancelled: "Invitation cancelled",
  employee_revoked: "Access revoked",
  product_updated: "Product changed",
  reversal: "Reversal",
  udhar: "Udhar sale",
  sale: "Sale",
  purchase: "Purchase",
  expense: "Expense",
  repayment: "Repayment",
  opening_stock: "Opening stock",
  opening_debt: "Opening udhar",
  stock_correction: "Stock adjustment",
  customer_created: "Customer added",
};
const time = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata",
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

export function ActivityRow({
  entry: e,
  reverse,
  stock = false,
}: {
  entry: Entry;
  reverse?: (entry: Entry) => void;
  stock?: boolean;
}) {
  const when = time.format(new Date(e.at));
  const title = (titles[e.kind] ?? e.kind) + (e.name ? " · " + e.name : "");
  const qty =
    e.quantity !== null && e.unit
      ? (e.quantity.startsWith("-") ? "" : "+") + stockLabel(e.quantity, e.unit)
      : "";
  const value = stock && qty ? qty : e.total ? rupees(e.total) : qty;
  const rows: [string, string][] = [
    ["When", when],
    ["Recorded by", e.actorName + " · " + e.actor.slice(0, 8)],
    ["Source", e.source],
  ];
  const d = e.details;
  if (e.original)
    rows.push(["Reverses", (titles[d.originalKind ?? ""] ?? "Entry") + " · " + e.original]);
  if (e.reversedBy) rows.push(["Reversed by receipt", e.reversedBy]);
  if (d.email) rows.push(["Account", d.email]);
  if (d.invite) rows.push(["Invitation", d.invite]);
  if (d.previousName)
    rows.push(
      ["Previous name", d.previousName],
      ["Previous price", d.previousPrice ? rupees(d.previousPrice) : "Unset"],
      ["Previous alert", d.previousThreshold ?? "Off"],
    );
  if ("previousPurchasePrice" in d)
    rows.push([
      "Previous purchase price",
      d.previousPurchasePrice ? rupees(d.previousPurchasePrice) : "Unset",
    ]);
  if ("purchasePrice" in d)
    rows.push(["Purchase price", d.purchasePrice ? rupees(d.purchasePrice) : "Unset"]);
  if ("price" in d)
    rows.push(
      ["Selling price", d.price ? rupees(d.price) : "Unset"],
      ["Low stock at", d.threshold ?? "Off"],
    );
  if (d.expected && d.count) rows.push(["Count", d.expected + " → " + d.count]);
  if (e.phone) rows.push(["Phone", e.phone]);
  if (e.reference) rows.push(["Bill reference", e.reference]);
  if (e.reason) rows.push(["Reason", e.reason]);
  e.lines.forEach((line, i) => {
    rows.push([
      (e.original ? "Original " : "") +
        (i + 1) +
        ". " +
        line.name +
        " · " +
        stockLabel(line.quantity, line.unit) +
        " × " +
        rupees(line.price),
      rupees(line.amount),
    ]);
    if (line.overrideReason && line.listedPrice)
      rows.push(
        ["Listed price · item " + (i + 1), rupees(line.listedPrice)],
        ["Reason for price override", line.overrideReason],
      );
  });
  if (qty) rows.push(["Stock change", qty]);
  if (e.total) rows.push(["Amount", rupees(e.total)]);
  if (e.received) rows.push(["Received", rupees(e.received)]);
  if (e.debt) rows.push(["Udhar change", rupees(e.debt)]);
  rows.push(["Receipt", e.id]);
  return (
    <Sheet
      className="list-row"
      title={title}
      trigger={
        <>
          <span
            className={"badge-icon " + (e.kind === "expense" ? "peach" : e.debt ? "gold" : "green")}
          >
            <ReceiptText size={19} />
          </span>
          <span className="row-text">
            <strong>{title}</strong>
            <small>
              {when} · {e.actorName} · {e.source}
              {e.reversedBy && " · Reversed"}
              {e.kind === "sale" && e.debt && " · " + rupees(e.debt) + " udhar"}
            </small>
          </span>
          <strong className="max-w-[42%] wrap-anywhere text-right">{value}</strong>
          <ChevronRight className="arrow" />
        </>
      }
    >
      <Details rows={rows} />
      {reverse && reversible(e) && (
        <Dialog.Close className="text-action mt-2" onClick={() => reverse(e)}>
          Reverse transaction
        </Dialog.Close>
      )}
    </Sheet>
  );
}

type Filter = Omit<ActivityQuery, "shop" | "offset">;

export function Timeline({
  shop,
  reverse,
  initial,
  team,
  ownerId,
  product,
  customer,
}: {
  shop: string;
  reverse?: (entry: Entry) => void;
  initial?: Entry[];
  team?: Snapshot["team"];
  ownerId?: string;
  product?: string;
  customer?: string;
}) {
  const [search, setSearch] = useState("");
  const actors = new Map<string, string>();
  if (ownerId) actors.set(ownerId, "Owner");
  for (const i of team ?? [])
    if (i.member && !actors.has(i.member)) actors.set(i.member, i.name + " · " + i.member.slice(0, 8));
  const [filter, setFilter] = useState<Filter>({ product, customer });
  const [page, setPage] = useState<{ items: Entry[]; more: boolean }>();
  const [failed, setFailed] = useState(false);
  const [pending, transition] = useTransition();
  const rows = page?.items ?? initial?.slice(0, 20);
  const hasMore = page?.more ?? (initial?.length ?? 0) > 20;
  function load(next: Filter, more = false) {
    setFilter(next);
    setFailed(false);
    const previous = more && rows ? rows : [];
    transition(async () => {
      const result = await history({ ...next, shop, offset: previous.length }).catch(() => null);
      if (!result) {
        setFailed(true);
        setPage({ items: [], more: false });
        return;
      }
      setPage({ items: [...previous, ...result.slice(0, 20)], more: result.length > 20 });
    });
  }
  return (
    <>
      {initial && (
        <div className="entry-fields grid-cols-1 sm:grid-cols-2">
          <form
            className="flex items-end gap-2 sm:col-span-2"
            onSubmit={(e) => {
              e.preventDefault();
              load({ ...filter, search: search.trim() || undefined });
            }}
          >
            <label className="min-w-0 flex-1">
              Search activity
              <input
                type="search"
                maxLength={120}
                placeholder="Name, item, reason or receipt"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>
            <button className="save-entry" disabled={pending}>
              Search
            </button>
          </form>
          {ownerId && (
            <label>
              Employee
              <select
                disabled={pending}
                value={filter.actor ?? ""}
                onChange={(e) => load({ ...filter, actor: e.target.value || undefined })}
              >
                <option value="">Everyone</option>
                {Array.from(actors, ([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            Entry source
            <select
              disabled={pending}
              value={filter.source ?? ""}
              onChange={(e) =>
                load({ ...filter, source: (e.target.value as Filter["source"]) || undefined })
              }
            >
              <option value="">All sources</option>
              <option value="manual">Manual</option>
              <option value="voice">Voice</option>
            </select>
          </label>
          <label>
            Date
            <input
              type="date"
              value={filter.day ?? ""}
              disabled={pending}
              onChange={(e) => load({ ...filter, day: e.target.value || undefined })}
            />
          </label>
          <label>
            Type
            <select
              value={filter.kind ?? ""}
              disabled={pending}
              onChange={(e) => load({ ...filter, kind: e.target.value || undefined })}
            >
              <option value="">All entries</option>
              {Object.entries(titles).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {pending ? (
        <p role="status">Loading history…</p>
      ) : failed ? (
        <button className="text-action" onClick={() => load(filter)}>
          Couldn’t load history. Try again
        </button>
      ) : !rows ? (
        <button className="text-action" onClick={() => load(filter)}>
          {product ? "Show stock movements" : "Show credit ledger"}
        </button>
      ) : (
        <div className="panel">
          {!rows.length && <p className="py-4 text-sm">No entries found</p>}
          {rows.map((e) => (
            <ActivityRow key={e.id} entry={e} reverse={reverse} stock={!!product} />
          ))}
          {hasMore && (
            <button className="text-action" onClick={() => load(filter, true)}>
              Load older entries
            </button>
          )}
        </div>
      )}
    </>
  );
}
