"use client";

import { useState, useTransition } from "react";
import { ChevronRight, ReceiptText } from "lucide-react";
import { Details, Sheet } from "@/modules/shop/ui";
import { history } from "./actions";
import { rupees, stockLabel, type Entry, type ActivityQuery } from "./domain";

const titles: Record<string, string> = {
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
  owner,
  stock = false,
}: {
  entry: Entry;
  owner: string;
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
    ["Recorded by", owner],
    ["Source", e.source],
  ];
  if (e.phone) rows.push(["Phone", e.phone]);
  if (e.reference) rows.push(["Bill reference", e.reference]);
  if (e.reason) rows.push(["Reason", e.reason]);
  e.lines.forEach((line, i) =>
    rows.push([
      i +
        1 +
        ". " +
        line.name +
        " · " +
        stockLabel(line.quantity, line.unit) +
        " × " +
        rupees(line.price),
      rupees(line.amount),
    ]),
  );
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
          <span className={"badge-icon " + (e.kind === "expense" ? "peach" : e.debt ? "gold" : "green")}>
            <ReceiptText size={19} />
          </span>
          <span className="row-text">
            <strong>{title}</strong>
            <small>
              {when}
              {e.kind === "sale" && e.debt && " · " + rupees(e.debt) + " udhar"}
            </small>
          </span>
          <strong className="max-w-[42%] wrap-anywhere text-right">{value}</strong>
          <ChevronRight className="arrow" />
        </>
      }
    >
      <Details rows={rows} />
    </Sheet>
  );
}

type Filter = Omit<ActivityQuery, "shop" | "offset">;

export function Timeline({
  shop,
  owner,
  initial,
  product,
  customer,
}: {
  shop: string;
  owner: string;
  initial?: Entry[];
  product?: string;
  customer?: string;
}) {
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
            <ActivityRow key={e.id} entry={e} owner={owner} stock={!!product} />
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
