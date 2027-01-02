"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import {
  BookOpen,
  ChevronRight,
  HandCoins,
  PackagePlus,
  ReceiptIndianRupee,
  ShoppingBag,
} from "lucide-react";
import { Filters, NoResults, SearchBox } from "@/modules/shop/ui";
import { customerBalance } from "./actions";
import { ActivityRow, Timeline } from "./activity";
import { Editor } from "./editor";
import { isLow, milli, rupees, stockLabel, type Snapshot, type Role } from "./domain";
import { customerLabel, type Start } from "./review";

export type Screen = "Home" | "Inventory" | "Udhar" | "Activity";
type Props = { data: Snapshot; screen: Screen; role: Role; actor: string };
const shortcuts = [
  ["sale", "New sale", ShoppingBag, "green"],
  ["purchase", "Purchase", PackagePlus, "blue"],
  ["expense", "Expense", ReceiptIndianRupee, "peach"],
  ["repayment", "Repayment", HandCoins, "teal"],
] as const;

function AccountBalance({ shop, customer }: { shop: string; customer: string }) {
  const [balance, setBalance] = useState<string | null>();
  const [pending, setPending] = useState(false);
  if (balance != null) return <p className="hint">Outstanding {rupees(balance)}</p>;
  return (
    <button
      className="text-action mr-3"
      disabled={pending}
      onClick={async () => {
        setPending(true);
        setBalance(await customerBalance(shop, customer).catch(() => null));
        setPending(false);
      }}
    >
      {pending ? "Checking…" : balance === null ? "Retry balance lookup" : "Check balance"}
    </button>
  );
}

function Summary({ data }: { data: Snapshot }) {
  if (!data.totals) return null;
  const { sales, received, credit, purchases, expenses } = data.totals;
  return (
    <section aria-label="Daily overview" className="summary">
      <h1>Today’s sales</h1>
      <div className="sales-total">
        <strong>{rupees(sales)}</strong>
      </div>
      <dl>
        {[
          ["Received", received],
          ["New udhar", credit],
          ["Purchases", purchases],
          ["Expenses", expenses],
        ].map(([name, value]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd>{rupees(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function Employees({ data, start }: { data: Snapshot; start: (value: Start) => void }) {
  const [copy, setCopy] = useState("");
  return (
    <details className="panel my-3">
      <summary className="list-row cursor-pointer text-primary">
        <strong className="mr-auto">Manage employees</strong>
        <ChevronRight size={18} />
      </summary>
      <p className="py-2 text-sm">
        Share the sign-in link with the invited employee. They’ll see an invitation after verifying
        their email.
      </p>
      <div className="flex flex-wrap items-center gap-3 pb-3">
        <button className="save-entry" onClick={() => start({ kind: "invite" })}>
          Invite employee
        </button>
        <button
          className="text-action"
          onClick={async () => {
            const url = window.location.origin + "/auth";
            try {
              await navigator.clipboard.writeText(url);
              setCopy("Sign-in link copied");
            } catch {
              setCopy(url);
            }
          }}
        >
          Copy sign-in link
        </button>
        {copy && (
          <span role="status" className="wrap-anywhere text-sm">
            {copy}
          </span>
        )}
      </div>
      {data.team?.map((i) => (
        <div
          key={i.id}
          className="flex flex-wrap items-center justify-between gap-2 border-t py-2 text-sm"
        >
          <div className="min-w-0 wrap-anywhere">
            <strong>{i.name}</strong> · {i.state}
            <p>{i.email}</p>
          </div>
          {i.state !== "revoked" && (
            <button
              className="text-action"
              onClick={() =>
                start({
                  kind: i.state === "active" ? "revoke_employee" : "cancel_invite",
                  invite: i.id,
                })
              }
            >
              {i.state === "active" ? "Revoke access" : "Cancel invite"}
            </button>
          )}
        </div>
      ))}
      <p className="pb-3 text-xs text-muted-foreground">
        Cancel expired invitations before inviting the same email again.
      </p>
    </details>
  );
}

export function ShopScreens({ data, screen, role, actor }: Props) {
  const owner = role === "owner";
  const params = useSearchParams();
  const router = useRouter();
  const [start, setStart] = useState<Start>();
  const [message, setMessage] = useState("");
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>(params.get("filter") === "low" ? "Low stock" : "All");
  const { products, customers, entries, totals } = data;
  const low = products.filter(isLow);
  const borrowers = customers.filter((c) => c.balance !== "0").length;
  const outstanding = rupees(
    String(customers.reduce((sum, c) => sum + BigInt(c.balance ?? "0"), BigInt(0))),
  );
  const inventory = screen === "Inventory";
  const matches = (text: string) => text.toLowerCase().includes(query.trim().toLowerCase());
  const visibleProducts = products.filter(
    (p) =>
      matches(p.name) && (filter === "All" || (filter === "Low stock" ? isLow(p) : !milli(p.stock))),
  );
  const accounts = customers.filter(
    (c) =>
      matches(customerLabel(c)) &&
      (filter === "All" || (filter === "Settled" ? c.balance === "0" : c.balance !== "0")),
  );
  const first = entries[0]?.id;
  const empty = inventory ? !products.length : !customers.length;
  const noMatch = inventory ? !visibleProducts.length : !accounts.length;

  // Refresh across India-local midnight, including a phone resuming from sleep.
  useEffect(() => {
    const midnight = Date.parse(data.today + "T00:00:00+05:30") + 86400000;
    const refresh = () => {
      if (Date.now() >= midnight) router.refresh();
    };
    const timer = setTimeout(refresh, Math.max(1000, midnight - Date.now() + 500));
    window.addEventListener("focus", refresh);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", refresh);
    };
  }, [data.today, router]);

  return (
    <>
      {message && (
        <p role="status" className="hint mb-4 flex items-center justify-between">
          {message}
          <button className="text-action" onClick={() => setMessage("")}>
            Dismiss
          </button>
        </p>
      )}
      {screen === "Home" ? (
        <>
          {owner ? <Summary data={data} /> : <h1 className="mb-3 text-xl font-bold">Shop entries</h1>}
          <section
            aria-label="Quick actions"
            className="shortcuts"
            style={owner ? undefined : { gridTemplateColumns: "1fr 1fr" }}
          >
            {shortcuts
              .filter(([kind]) => owner || kind === "sale" || kind === "repayment")
              .map(([kind, label, Icon, color]) => (
                <button key={kind} className="shortcut" onClick={() => setStart({ kind })}>
                  <span className={"badge-icon " + color}>
                    <Icon size={21} />
                  </span>
                  {label}
                </button>
              ))}
          </section>
          {owner && <Employees data={data} start={setStart} />}
          <div className="overview">
            {owner && totals && (
              <Link href="/udhar" className="udhar-link">
                <BookOpen size={22} />
                <span className="row-text">
                  <strong>Outstanding udhar</strong>
                  <small>
                    {borrowers} {borrowers === 1 ? "customer" : "customers"} ·{" "}
                    {rupees(totals.repayments)} repaid today
                  </small>
                </span>
                <strong className="max-w-[45%] wrap-anywhere text-lg">{outstanding}</strong>
                <ChevronRight size={18} />
              </Link>
            )}
            <section className="panel recent">
              <div className="panel-heading">
                <h2>Recent activity</h2>
                <Link href="/activity">View all</Link>
              </div>
              {!entries.length && <p className="py-5 text-muted-foreground">No entries yet</p>}
              {entries.slice(0, 5).map((e) => (
                <ActivityRow key={e.id} entry={e} />
              ))}
            </section>
            <section className="panel alerts">
              <div className="panel-heading">
                <h2>
                  Low stock <span>{low.length}</span>
                </h2>
                <Link href="/inventory?filter=low">View all</Link>
              </div>
              {!products.length && owner ? (
                <button className="text-action" onClick={() => setStart({ kind: "product" })}>
                  Add your first product
                </button>
              ) : (
                !low.length && <p className="pb-4 text-sm">No low-stock alerts</p>
              )}
              {low.slice(0, 5).map((p) => (
                <Link key={p.id} className="list-row" href={"/inventory?product=" + p.id}>
                  <span className="row-text">
                    <strong>{p.name}</strong>
                  </span>
                  <span className="stock low">{stockLabel(p.stock, p.unit)} left</span>
                  <ChevronRight className="arrow" />
                </Link>
              ))}
            </section>
          </div>
        </>
      ) : screen === "Activity" ? (
        <section className="screen">
          <h1>Activity</h1>
          {!owner && <p className="hint">Showing your entries only.</p>}
          <Timeline
            shop={data.shop}
            initial={entries}
            key={first}
            team={owner ? data.team : undefined}
            ownerId={owner ? actor : undefined}
            reverse={owner ? (original) => setStart({ kind: "reversal", original }) : undefined}
          />
        </section>
      ) : (
        <section className="screen">
          <div className="flex items-center justify-between gap-2">
            <h1>{screen}</h1>
            {(!inventory || owner) && (
              <button
                className="save-entry"
                onClick={() => setStart({ kind: inventory ? "product" : "customer" })}
              >
                {inventory ? "Add product" : "Add customer"}
              </button>
            )}
          </div>
          {!inventory && owner && totals && (
            <dl className="balances">
              {[
                ["Outstanding", outstanding],
                ["Given today", rupees(totals.credit)],
                ["Repaid today", rupees(totals.repayments)],
              ].map(([name, value]) => (
                <div className="min-w-0 wrap-anywhere" key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          <SearchBox
            label={inventory ? "Search products" : "Search name or phone"}
            query={query}
            onChange={setQuery}
          />
          {(owner || inventory) && (
            <Filters
              label={screen + " filters"}
              active={filter}
              onChange={setFilter}
              options={
                inventory ? ["All", "Low stock", "Out of stock"] : ["All", "Outstanding", "Settled"]
              }
            />
          )}
          {empty ? (
            <p className="panel py-8 text-center">
              {inventory ? "No products yet" : "No customers yet"}
            </p>
          ) : noMatch ? (
            <NoResults
              reset={() => {
                setFilter("All");
                setQuery("");
              }}
            />
          ) : (
            <div className="panel">
              {inventory
                ? visibleProducts.map((p) => (
                    <details key={p.id} open={params.get("product") === p.id}>
                      <summary className="list-row">
                        <span className="row-text">
                          <strong>{p.name}</strong>
                          <small>
                            {p.price ? rupees(p.price) + " / " + p.unit : "No selling price"}
                          </small>
                        </span>
                        <span className={isLow(p) ? "stock low" : "stock"}>
                          {isLow(p) ? "Low · " : ""}
                          {stockLabel(p.stock, p.unit)}
                        </span>
                        <ChevronRight className="arrow" />
                      </summary>
                      <p className="text-sm">
                        Low stock alert{" "}
                        {p.threshold === null ? "off" : "at " + p.threshold + " " + p.unit}
                      </p>
                      {owner && (
                        <>
                          <p className="text-sm">
                            Purchase price{" "}
                            {p.purchasePrice ? rupees(p.purchasePrice) + " / " + p.unit : "unset"}
                          </p>
                          <button
                            className="text-action mr-3"
                            onClick={() => setStart({ kind: "purchase", product: p.id })}
                          >
                            Restock
                          </button>
                          <button
                            className="text-action mr-3"
                            onClick={() => setStart({ kind: "adjustment", product: p.id })}
                          >
                            Adjust stock
                          </button>
                          <button
                            className="text-action mr-3"
                            onClick={() => setStart({ kind: "edit_product", product: p.id })}
                          >
                            Edit product
                          </button>
                        </>
                      )}
                      {!owner && <p className="text-sm">Showing your own movements only.</p>}
                      <Timeline shop={data.shop} product={p.id} key={first} />
                    </details>
                  ))
                : accounts.map((c) => (
                    <details key={c.id}>
                      <summary className="list-row">
                        <span className="row-text">
                          <strong>{c.name}</strong>
                          <small>{c.phone || c.id.slice(0, 8)}</small>
                        </span>
                        {c.balance !== null && (
                          <strong className="max-w-[45%] wrap-anywhere">{rupees(c.balance)}</strong>
                        )}
                        <ChevronRight className="arrow" />
                      </summary>
                      {!owner && <AccountBalance key={first} shop={data.shop} customer={c.id} />}
                      {c.balance !== "0" && (
                        <button
                          className="text-action mr-3"
                          onClick={() => setStart({ kind: "repayment", customer: c.id })}
                        >
                          Record repayment
                        </button>
                      )}
                      {owner && !c.hasOpening && (
                        <button
                          className="text-action mr-3"
                          onClick={() => setStart({ kind: "opening_debt", customer: c.id })}
                        >
                          Add opening udhar
                        </button>
                      )}
                      {!owner && <p className="text-sm">Showing your own entries only.</p>}
                      <Timeline shop={data.shop} customer={c.id} key={first} />
                    </details>
                  ))}
            </div>
          )}
        </section>
      )}
      {start && (
        <Editor
          start={start}
          shop={data}
          close={() => setStart(undefined)}
          saved={(msg) => {
            setMessage(msg);
            setStart(undefined);
            setFilter("All");
            setQuery("");
          }}
        />
      )}
    </>
  );
}
