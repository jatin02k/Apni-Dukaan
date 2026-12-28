"use client";

import { Dialog } from "@base-ui/react/dialog";
import { CircleAlert, Inbox, Search, X } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";
import { Button } from "@/components/ui/button";

export function Sheet({ title, trigger, className, label, children }: {
  title: string;
  trigger: ReactNode;
  className: string;
  label?: string;
  children: ReactNode;
}) {
  return (
    <Dialog.Root>
      <Dialog.Trigger className={className} aria-label={label}>{trigger}</Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-40 bg-[#122d23]/40" />
        <Dialog.Popup className="sheet wrap-anywhere">
          <div className="mb-4 flex items-center justify-between gap-2">
            <Dialog.Title className="text-xl font-bold">{title}</Dialog.Title>
            <Dialog.Close className="icon-button -mr-2" aria-label="Close"><X /></Dialog.Close>
          </div>
          {children}
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Details({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="divide-y text-sm">
      {rows.map(([name, value]) => (
        <div key={name} className="flex items-center justify-between gap-4 py-3">
          <dt className="text-muted-foreground">{name}</dt>
          <dd className="text-right font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SearchBox({ label, query, onChange }: {
  label: string; query: string; onChange: (value: string) => void;
}) {
  return (
    <label className="flex min-h-12 flex-1 items-center gap-3 rounded-xl border bg-card px-4 focus-within:ring-2 focus-within:ring-primary">
      <Search size={19} className="text-muted-foreground" />
      <input type="search" aria-label={label} placeholder={label} value={query}
        className="min-w-0 flex-1 outline-none placeholder:text-muted-foreground"
        onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

export function Filters<T extends string>({ label, options, active, onChange }: {
  label: string; options: readonly T[]; active: T; onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <button key={option} aria-pressed={active === option} onClick={() => onChange(option)}
          className="min-h-11 min-w-11 rounded-full border bg-card px-4 text-sm font-semibold hover:border-primary aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:text-white">
          {option}
        </button>
      ))}
    </div>
  );
}

export function Loading() {
  return (
    <div role="status" aria-busy="true" className="space-y-5 motion-safe:animate-pulse">
      <span className="sr-only">Loading shop data</span>
      <div className="h-36 rounded-2xl bg-secondary" />
      {[1, 2, 3, 4].map((row) => <div key={row} className="h-14 rounded-xl bg-secondary" />)}
    </div>
  );
}

export function Notice({ title, message, action, onAction, error = false }: {
  title: string; message: string; action: string; onAction: () => void; error?: boolean;
}) {
  const Icon = error ? CircleAlert : Inbox;
  return (
    <div className="panel flex flex-col items-center gap-3 px-5 py-14 text-center">
      <Icon size={32} className={error ? "text-destructive" : "text-primary"} />
      <div role={error ? "alert" : "status"}>
        <h2 className="text-lg font-bold">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{message}</p>
      </div>
      <Button className="mt-2 min-h-11 px-5" onClick={onAction}>{action}</Button>
    </div>
  );
}

export function NoResults({ reset }: { reset: () => void }) {
  return <Notice title="No matches" message="Try a different search or filter." action="Clear filters" onAction={reset} />;
}

// Reproducible screen previews without delaying normal navigation or making a fake API.
function PreviewState({ children, name }: { children: ReactNode; name: string }) {
  const state = useSearchParams().get("state");
  const router = useRouter();
  const path = usePathname();
  const restore = () => router.replace(path);
  if (state === "loading") return <Loading />;
  if (state === "error") return <Notice error title={"Couldn’t load " + name}
    message="Check your connection and try again." action="Try again" onAction={restore} />;
  if (state === "empty") return <Notice title={"No " + name + " yet"}
    message="This shop has no records to show." action="View sample data" onAction={restore} />;
  return children;
}

export function Screen({ children, name }: { children: ReactNode; name: string }) {
  return <Suspense fallback={<Loading />}><PreviewState name={name}>{children}</PreviewState></Suspense>;
}
