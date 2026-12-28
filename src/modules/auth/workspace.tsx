import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Loading } from "@/modules/shop/ui";
import { currentShop } from "@/lib/server/supabase";
import { Header, Navigation } from "@/modules/shop/shell";
import { SignOut } from "./form";

export function ShopUnavailable() {
  return (
    <main id="main" className="frame space-y-4 py-12">
      <h1 className="text-xl font-bold" role="alert">Couldn’t load your shop</h1>
      <p>Check the connection and database setup, then try again.</p>
      <form action="/"><button className="min-h-11 font-semibold text-primary">Try again</button></form>
      <SignOut />
    </main>
  );
}

const sections = {
  Home: ["activity_events", "entries"],
  Inventory: ["products", "products"],
  Udhar: ["customers", "customers"],
  Activity: ["activity_events", "entries"],
} as const;

type WorkspaceProps = { screen: keyof typeof sections };

export function Workspace(props: WorkspaceProps) {
  return (
    <Suspense fallback={<Loading />}>
      <WorkspaceContent {...props} />
    </Suspense>
  );
}

// Only check whether the shop is empty. Business reads and posting belong to later phases.
async function WorkspaceContent({ screen }: WorkspaceProps) {
  const session = await currentShop();
  if (session.status === "unavailable") return <ShopUnavailable />;
  if (!session.shop) redirect("/onboarding");
  const { client, shop, email } = session;
  const [table, noun] = sections[screen];
  const { data, error } = await client.from(table).select("id").eq("shop_id", shop.id).limit(1);
  if (error || !data) return <ShopUnavailable />;
  const empty = data.length === 0;
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata", weekday: "long", day: "numeric", month: "long",
  }).format(new Date());

  return <>
    <Header shop={{ name: shop.name, owner: email, date }} />
    <main id="main" tabIndex={-1} className="frame outline-none">
      {screen === "Home" && empty ? (
        <section className="summary mb-5">
          <h1>Today’s sales</h1>
          <div className="sales-total"><strong>₹0</strong></div>
          <dl>{["Received", "New udhar", "Purchases", "Expenses"].map((label) => (
            <div key={label}><dt>{label}</dt><dd>₹0</dd></div>
          ))}</dl>
        </section>
      ) : <h1 className="mb-5 text-2xl font-bold">{screen}</h1>}
      <section className="panel py-10 text-center">
        <h2 className="text-lg font-bold">{empty ? "No " + noun + " yet" : "Shop connected"}</h2>
        <p className="mt-2 text-sm text-muted-foreground">
          {empty ? "Your shop is ready. Transaction entry is not available yet." :
            "Your shop has records. This view is not available yet."}
        </p>
      </section>
    </main>
    <Navigation />
  </>;
}
