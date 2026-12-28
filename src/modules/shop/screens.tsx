"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ChevronRight } from "lucide-react";
import { accounts, days, isLow, money, outstanding, products, summarize, today, types } from "./data";
import { EntryRow, StockRow } from "./rows";
import { Details, Filters, NoResults, SearchBox, Sheet } from "./ui";

const stockOptions = ["All", "Low stock", "Out of stock"] as const;

export function Inventory() {
  const router = useRouter();
  const value = useSearchParams().get("filter");
  const filter = value === "low" ? "Low stock" : value === "out" ? "Out of stock" : "All";
  function setFilter(next: typeof stockOptions[number]) {
    const search = next === "All" ? "" : next === "Low stock" ? "?filter=low" : "?filter=out";
    router.replace("/preview/inventory" + search, { scroll: false });
  }
  const [query, setQuery] = useState("");
  const results = products.filter((p) =>
    (p.name + " " + p.pack).toLowerCase().includes(query.toLowerCase().trim()) &&
    (filter === "All" || (filter === "Low stock" ? isLow(p) : p.stock === 0)),
  );
  return (
    <section className="screen">
      <h1>Inventory</h1>
      <SearchBox label="Search products" query={query} onChange={setQuery} />
      <Filters label="Stock level" options={stockOptions} active={filter} onChange={setFilter} />
      <p className="result-count" role="status">{results.length} {results.length === 1 ? "product" : "products"}</p>
      {results.length ? <div className="panel">
        {results.map((p) => <StockRow key={p.name} product={p} />)}
      </div> : <NoResults reset={() => { setQuery(""); setFilter("All"); }} />}
    </section>
  );
}

const balances = ["All", "Outstanding", "Settled"] as const;

export function Udhar() {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<typeof balances[number]>("All");
  const results = accounts.filter((a) =>
    a.name.toLowerCase().includes(query.toLowerCase().trim()) &&
    (filter === "All" || (filter === "Outstanding" ? a.balance > 0 : a.balance === 0)),
  );
  const { credit, repayments } = summarize(today);
  return (
    <section className="screen">
      <h1>Udhar</h1>
      <dl className="balances">
        <div><dt>Total outstanding</dt><dd>{money(outstanding)}</dd></div>
        <div><dt>Given today</dt><dd>{money(credit)}</dd></div>
        <div><dt>Repaid today</dt><dd>{money(repayments)}</dd></div>
      </dl>
      <SearchBox label="Search customers" query={query} onChange={setQuery} />
      <Filters label="Balance" options={balances} active={filter} onChange={setFilter} />
      <p className="result-count" role="status">{results.length} {results.length === 1 ? "customer" : "customers"}</p>
      {results.length ? <div className="panel">
        {results.map(({ name, balance, opening, entries }) => (
          <Sheet key={name} className="list-row" title={name} trigger={<>
            <span className="badge-icon green font-bold">{name.split(" ").map((s) => s[0])}</span>
            <span className="row-text"><strong>{name}</strong>
              <small>{entries[0] ? entries[0].day + " · " + (entries[0].credit ? "Credit sale" : "Repayment") : "Opening balance"}</small>
            </span>
            <strong>{balance ? money(balance) : "Settled"}</strong>
            <ChevronRight className="arrow" />
          </>}>
            <Details rows={[
              ["Opening balance", money(opening)],
              ...entries.toReversed().map((e): [string, string] => [
                e.day + " · " + e.time + (e.credit ? " · Udhar" : " · Repayment"),
                e.credit ? "+" + money(e.credit) : "−" + money(e.amount),
              ]),
              ["Outstanding", money(balance)],
            ]} />
          </Sheet>
        ))}
      </div> : <NoResults reset={() => { setQuery(""); setFilter("All"); }} />}
    </section>
  );
}

const activityTypes = ["All", ...types] as const;
const dates = ["Both days", "Today", "Yesterday"] as const;

export function Activity() {
  const [filter, setFilter] = useState<typeof activityTypes[number]>("All");
  const [date, setDate] = useState<string>("Both days");
  const groups = Object.entries(days)
    .filter(([day]) => date === "Both days" || date === day)
    .map(([day, entries]) => ({ day, entries: entries.filter((e) => filter === "All" || e.kind === filter) }))
    .filter(({ entries }) => entries.length);
  return (
    <section className="screen">
      <div className="flex items-center justify-between">
        <h1>Activity</h1>
        <select className="min-h-11 rounded-xl border bg-card px-3 text-sm font-semibold"
          aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)}>
          {dates.map((day) => <option key={day}>{day}</option>)}
        </select>
      </div>
      <Filters label="Transaction type" options={activityTypes} active={filter} onChange={setFilter} />
      {groups.length ? groups.map(({ day, entries }) => (
        <section key={day} className="space-y-2">
          <h2 className="result-count">{day}</h2>
          <div className="panel">
            {entries.map((entry) => <EntryRow key={entry.time} entry={{ ...entry, day }} />)}
          </div>
        </section>
      )) : <NoResults reset={() => { setFilter("All"); setDate("Both days"); }} />}
    </section>
  );
}
