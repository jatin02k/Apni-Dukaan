"use client";

import { ChevronRight, HandCoins, PackagePlus, ReceiptIndianRupee, ShoppingBag, BookOpen } from "lucide-react";
import { type Entry, type Product, isLow, money, shop } from "./data";
import { Details, Sheet } from "./ui";

export const actions = {
  Sale: { icon: ShoppingBag, color: "green" },
  Purchase: { icon: PackagePlus, color: "blue" },
  Expense: { icon: ReceiptIndianRupee, color: "peach" },
  Repayment: { icon: HandCoins, color: "teal" },
  Udhar: { icon: BookOpen, color: "gold" },
};

export function EntryRow({ entry }: { entry: Entry & { day?: string } }) {
  const { amount, kind, credit, customer, items, time, note } = entry;
  const { icon: Icon, color } = actions[credit ? "Udhar" : kind];
  const partial = credit && credit < amount;
  const title = customer ? (partial ? "Sale" : credit ? "Udhar" : kind) + " · " + customer : note ?? "Cash sale";
  const outgoing = kind === "Expense" || kind === "Purchase";
  const subtitle = partial ? money(credit) + " on udhar" : note ? kind : items ? items + " items" : "Udhar received";
  return (
    <Sheet className="list-row" title={title} trigger={<>
      <span className={"badge-icon " + color}><Icon size={20} /></span>
      <span className="row-text"><strong>{title}</strong><small>{time} · {subtitle}</small></span>
      <strong className={outgoing ? "text-foreground" : credit ? "text-[#975009]" : "text-primary"}>
        {outgoing ? "−" : credit ? "" : "+"}{money(amount)}
      </strong>
      <ChevronRight className="arrow" />
    </>}>
      <Details rows={[
        ["Type", credit ? "Credit sale" : kind],
        ["When", (entry.day ?? "Today") + ", " + time],
        ["Recorded by", shop.owner],
        ["Source", "Manual"],
        ...(items ? [["Items", items] as [string, number]] : []),
        ["Amount", money(amount)],
        ...(credit ? [["Received", money(amount - credit)], ["New udhar", money(credit)]] as [string, string][] : []),
      ]} />
    </Sheet>
  );
}

// Small pack illustrations keep loose and packaged goods distinguishable at a glance.
const packColors: Record<string, [string, string]> = {
  salt: ["#faf9f1", "#185497"], milk: ["#f4fcff", "#2485b2"],
  atta: ["#c93922", "#ffcb52"], rice: ["#f7e5ba", "#38754e"],
  tea: ["#098356", "#ffda68"], wash: ["#1f76ab", "#f56240"],
  biscuits: ["#ffc867", "#cd3427"], noodles: ["#face35", "#b62c20"],
  cookies: ["#287da3", "#ffc858"],
};

function Pack({ art }: { art: string }) {
  const [base, label] = packColors[art] ?? ["#eee", "#ccc"];
  return (
    <svg width="40" height="44" viewBox="0 0 40 44" aria-hidden="true">
      <ellipse cx="20" cy="40" rx="14" ry="2" fill="#192f23" opacity=".09" />
      {art === "oil" ? <>
        <rect x="15" y="2" width="10" height="6" rx="1.5" fill="#e18d1f" />
        <path d="M16 8h8v4l5 6v20q-9 3-18 0V18l5-6Z" fill="#f5be31" stroke="#d49c1f" />
        <path d="M14 17v18" stroke="#ffe998" strokeWidth="2" />
        <path d="M11 20h18v13H11Z" fill="#fff6d5" />
        <path d="M11 27q8-7 18-6v4q-9 1-18 6Z" fill="#db4524" />
      </> : art === "dal" || art === "sugar" ? <>
        <path d="M8 14 15 4l6 2 6-2 5 10-4 2q15 26-8 24Q-3 41 12 16Z" fill="#d6b786" />
        <ellipse cx="20" cy="12" rx="12" ry="5" fill={art === "dal" ? "#f6b03e" : "#fff"} stroke="#bca174"/>
        <path d="M14 20q-5 6-4 13m18-8 2 8" fill="none" stroke="#ac8757" />
      </> : <g transform="rotate(-5 20 22)">
        <path d="M7 4h26l-1 6q3 12 0 24l1 5H7l1-5q-3-12 0-24Z" fill={base} stroke="#273225" strokeOpacity=".2" />
        <path d="M7 6h26M7 37h26" stroke={label} strokeWidth="2" />
        <path d="M7 16q13-6 26-3v9L7 26Z" fill={label}/>
        <path d="M12 19l16-3m-14 6 12-2" stroke={base} strokeWidth="1.6" />
        <path d="M11 31q8-8 18 0-8 6-18 0Z" fill={art === "salt" ? "#e1773b" : label}/>
        <path d="M10 9q-2 13 0 24" stroke="white" opacity=".4" strokeWidth="2" />
      </g>}
    </svg>
  );
}

export function StockRow({ product, compact = false }: { product: Product; compact?: boolean }) {
  const { name, art, pack, stock, price, unit, threshold } = product;
  const stockUnit = stock === 1 ? unit.replace(/ches$/, "ch").replace(/s$/, "") : unit;
  const quantity = stock + " " + stockUnit;
  return (
    <Sheet className="list-row" title={name} trigger={<>
      <Pack art={art} />
      <span className="row-text"><strong>{name}</strong><small>{pack}{!compact && " · " + money(price)}</small></span>
      <span className={stock === 0 ? "stock out" : isLow(product) ? "stock low" : "stock"}>
        {stock === 0 ? "Out of stock" : compact ? stock + " left" : quantity}
      </span>
      <ChevronRight className="arrow" />
    </>}>
      <Details rows={[["Pack size", pack], ["Selling price", money(price) + (unit === "kg" ? " / kg" : "")],
        ["On hand", quantity], ["Low stock at", threshold + " " + unit],
        ["Status", !stock ? "Out of stock" : isLow(product) ? "Low stock" : "In stock"]]} />
    </Sheet>
  );
}
