"use client";

import Link from "next/link";
import { ArrowRight, ChevronRight, BookOpen, TrendingUp } from "lucide-react";
import { accounts, lowStock, money, outstanding, summarize, today, types, yesterday } from "./data";
import { actions, EntryRow, StockRow } from "./rows";
import { Details, Sheet } from "./ui";

const totals = summarize(today);
const growth = Math.round((totals.sales - summarize(yesterday).sales) * 100 / summarize(yesterday).sales);
const metrics = [
  ["Received", totals.received], ["New udhar", totals.credit],
  ["Purchases", totals.purchases], ["Expenses", totals.expenses],
] as const;

function Summary() {
  return (
    <section aria-label="Daily overview" className="summary">
      <h1>Today’s sales</h1>
      <div className="sales-total">
        <strong>{money(totals.sales)}</strong>
        <span><TrendingUp size={16} />{growth}% vs yesterday</span>
      </div>
      <dl>{metrics.map(([label, value]) => (
        <div key={label}><dt>{label}</dt><dd>{money(value)}</dd></div>
      ))}</dl>
    </section>
  );
}

function Shortcuts() {
  return (
    <section aria-label="Quick actions" className="shortcuts">
      {types.map((kind) => {
        const { icon: Icon, color } = actions[kind];
        const sample = today.find((e) => e.kind === kind);
        if (!sample) return null;
        const field = { Sale: "Customer", Purchase: "Supplier", Expense: "Description", Repayment: "Customer" }[kind];
        const label = kind === "Sale" ? "New sale" : kind;
        return (
          <Sheet key={kind} title={label} className="shortcut"
            trigger={<><span className={"badge-icon " + color}><Icon size={21} /></span>{label}</>}>
            <p className="hint">Sample {kind.toLowerCase()} preview. This demo cannot save transactions.</p>
            <Details rows={[[field, sample.customer ?? sample.note ?? "Walk-in"], ["Amount", money(sample.amount)]]} />
          </Sheet>
        );
      })}
    </section>
  );
}

function PanelHeading({ title, href, count }: { title: string; href: string; count?: number }) {
  return (
    <div className="panel-heading">
      <h2>{title}{count && <span>{count}</span>}</h2>
      <Link href={href} aria-label={"View all " + title.toLowerCase()}>View all <ArrowRight size={16} /></Link>
    </div>
  );
}

export function Home() {
  return (
    <>
      <Summary />
      <Shortcuts />
      <div className="overview">
        <Link href="/preview/udhar" className="udhar-link">
          <BookOpen size={22} />
          <span className="row-text">
            <strong>Outstanding udhar</strong>
            <small>{accounts.filter((a) => a.balance > 0).length} customers · {money(totals.repayments)} repaid today</small>
          </span>
          <strong className="text-lg">{money(outstanding)}</strong><ChevronRight size={18} />
        </Link>
        <section className="panel recent">
          <PanelHeading title="Recent activity" href="/preview/activity" />
          {today.slice(0, 5).map((entry) => <EntryRow key={entry.time} entry={entry} />)}
        </section>
        <section className="panel alerts">
          <PanelHeading title="Low stock" count={lowStock.length} href="/preview/inventory?filter=low" />
          {lowStock.map((product) => <StockRow key={product.name} product={product} compact />)}
        </section>
      </div>
    </>
  );
}
