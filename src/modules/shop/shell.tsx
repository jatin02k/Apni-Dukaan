"use client";

import { Bell, BookOpen, House, Mic, Package, ScrollText, Store } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { SignOut } from "@/modules/auth/form";
import type { Snapshot } from "@/modules/transactions/domain";
import { VoiceButton } from "@/modules/voice/button";
import { Details, Sheet } from "./ui";

export function Header({ shop, alerts, low }: {
  shop: { name: string; date: string; owner: string; role?: "owner"|"employee" };
  alerts?: number;
  low?: number;
}) {
  const preview = alerts !== undefined;
  return (
    <header>
      <div className="frame flex items-center gap-2 py-4 sm:gap-4 sm:py-6">
        <Link className="mr-auto flex min-w-0 items-center gap-3" href={preview ? "/preview" : "/"} aria-label={shop.name + " home"}>
          <span className="grid size-11 shrink-0 place-items-center rounded-[14px] bg-primary text-white"><Store size={25} /></span>
          <span className="min-w-0">
            <span className="block truncate text-lg leading-tight font-bold tracking-tight sm:text-xl">{shop.name}</span>
            <span className="block text-xs leading-5 text-muted-foreground sm:text-sm">{shop.date}</span>
          </span>
        </Link>
        {(preview || !!low) && <Link className="icon-button relative rounded-full border bg-card" href={preview ? "/preview/inventory?filter=low" : "/inventory?filter=low"}
          aria-label={(alerts ?? low) + " low stock alerts"}>
          <Bell size={21} />
          <span className="absolute top-2 right-2 size-2.5 rounded-full border-2 border-white bg-[#ce6d32]" />
        </Link>}
        <Sheet className="size-11 shrink-0 rounded-full bg-[#dae7d9] text-sm font-bold text-primary hover:bg-[#ccdeca]"
          title="Shop profile" label="Shop profile" trigger={preview ? "RS" : shop.owner[0].toUpperCase()}>
          <Details rows={[["Shop", shop.name], ["Role", shop.role==="employee"?"Employee":"Owner"], ["Account", shop.owner]]} />
          {preview ? <p className="hint">This preview uses sample data. Changes are not saved.</p> : <SignOut />}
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

export function Navigation({ preview = false, shop }: { preview?: boolean; shop?: Snapshot }) {
  const path = usePathname();
  const prefix = preview ? "/preview" : "";
  const items = links.map(({ name, href: route, icon: Icon }) => {
    const href = prefix + (preview && route === "/" ? "" : route);
    return (
      <Link key={name} href={href} aria-current={path === href ? "page" : undefined}>
        <Icon size={23} strokeWidth={path === href ? 2.3 : 1.8} />{name}
      </Link>
    );
  });
  return (
    <nav aria-label="Main" className="bottom-nav">
      <div className="mx-auto grid max-w-3xl grid-cols-5">
        {items.slice(0, 2)}
        {shop ? <VoiceButton shop={shop} /> :
          <Sheet title="Voice entry" className="voice" trigger={<><span><Mic size={27} /></span>Voice</>}>
            <p className="text-sm text-muted-foreground">Example voice request</p>
            <blockquote className="my-3 rounded-xl bg-secondary p-4 font-medium">“Sunita Devi paid back 500 rupees.”</blockquote>
            <Details rows={[["Suggested entry", "Repayment"], ["Customer", "Sunita Devi"], ["Amount", "₹500"]]} />
            <p className="hint">Preview only. The microphone is off and no entry will be saved.</p>
          </Sheet>}
        {items.slice(2)}
      </div>
    </nav>
  );
}
