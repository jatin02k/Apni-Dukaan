"use client";

import { Bell, BookOpen, House, Mic, Package, ScrollText, Store } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { lowStock, shop } from "./data";
import { Details, Sheet } from "./ui";

export function Header() {
  return (
    <header>
      <div className="frame flex items-center gap-2 py-4 sm:gap-4 sm:py-6">
        <Link className="mr-auto flex items-center gap-3" href="/" aria-label={shop.name + " home"}>
          <span className="grid size-11 place-items-center rounded-[14px] bg-primary text-white"><Store size={25} /></span>
          <span>
            <span className="block text-lg leading-tight font-bold tracking-tight sm:text-xl">{shop.name}</span>
            <span className="block text-xs leading-5 text-muted-foreground sm:text-sm">{shop.date}</span>
          </span>
        </Link>
        <Link className="icon-button relative rounded-full border bg-card" href="/inventory?filter=low"
          aria-label={lowStock.length + " low stock alerts"}>
          <Bell size={21} />
          <span className="absolute top-2 right-2 size-2.5 rounded-full border-2 border-white bg-[#ce6d32]" />
        </Link>
        <Sheet className="size-11 rounded-full bg-[#dae7d9] text-sm font-bold text-primary hover:bg-[#ccdeca]"
          title={shop.owner} label="Shop profile" trigger="RS">
          <Details rows={[["Shop", shop.name], ["Role", "Owner"], ["Snapshot", shop.date + " 2026"]]} />
          <p className="hint">This preview uses sample data. Changes are not saved.</p>
        </Sheet>
      </div>
    </header>
  );
}

const links = [
  { name: "Home", href: "/", icon: House },
  { name: "Inventory", href: "/inventory", icon: Package },
  { name: "Udhar", href: "/udhar", icon: BookOpen },
  { name: "Activity", href: "/activity", icon: ScrollText },
];

export function Navigation() {
  const path = usePathname();
  const items = links.map(({ name, href, icon: Icon }) => (
    <Link key={name} href={href} aria-current={path === href ? "page" : undefined}>
      <Icon size={23} strokeWidth={path === href ? 2.3 : 1.8} />{name}
    </Link>
  ));
  return (
    <nav aria-label="Main" className="bottom-nav">
      <div className="mx-auto grid max-w-3xl grid-cols-5">
        {items.slice(0, 2)}
        <Sheet title="Voice entry" className="voice" trigger={<><span><Mic size={27} /></span>Voice</>}>
          <p className="text-sm text-muted-foreground">Example voice request</p>
          <blockquote className="my-3 rounded-xl bg-secondary p-4 font-medium">“Sunita Devi paid back 500 rupees.”</blockquote>
          <Details rows={[["Suggested entry", "Repayment"], ["Customer", "Sunita Devi"], ["Amount", "₹500"]]} />
          <p className="hint">Preview only. The microphone is off and no entry will be saved.</p>
        </Sheet>
        {items.slice(2)}
      </div>
    </nav>
  );
}
