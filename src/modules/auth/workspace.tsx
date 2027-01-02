import { Suspense } from "react";
import { redirect } from "next/navigation";
import { Loading } from "@/modules/shop/ui";
import { currentShop } from "@/lib/server/supabase";
import { Header, Navigation } from "@/modules/shop/shell";
import { ShopScreens, type Screen } from "@/modules/transactions/screens";
import { snapshot, isLow } from "@/modules/transactions/domain";
import { SignOut } from "./form";

export function ShopUnavailable() {
  return (
    <main id="main" className="frame space-y-4 py-12">
      <h1 className="text-xl font-bold" role="alert">
        Couldn’t load your shop
      </h1>
      <p>Check the connection and database setup, then try again.</p>
      <form action="/">
        <button className="min-h-11 font-semibold text-primary">Try again</button>
      </form>
      <SignOut />
    </main>
  );
}

type WorkspaceProps = { screen: Screen };

export function Workspace(props: WorkspaceProps) {
  return (
    <Suspense fallback={<Loading />}>
      <WorkspaceContent {...props} />
    </Suspense>
  );
}

async function WorkspaceContent({ screen }: WorkspaceProps) {
  const session = await currentShop();
  if (session.status === "unavailable") return <ShopUnavailable />;
  if (!session.shop) redirect("/onboarding");
  const { client, shop, email } = session;
  const { data, error } = await client.rpc("shop_snapshot");
  const result = snapshot.safeParse(data);
  if (
    error ||
    !result.success ||
    result.data.shop !== shop.id ||
    (shop.role === "employee" &&
      (result.data.totals !== null ||
        result.data.products.some((p) => p.purchasePrice != null) ||
        result.data.customers.some((c) => c.balance !== null) ||
        result.data.team?.length ||
        result.data.entries.some((e) => e.actor !== session.actor)))
  )
    return <ShopUnavailable />;
  const date = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(new Date(result.data.today + "T00:00:00+05:30"));

  return (
    <>
      <Header
        shop={{ name: shop.name, owner: email, date, role: shop.role }}
        low={result.data.products.filter(isLow).length}
      />
      <main id="main" tabIndex={-1} className="frame outline-none">
        <ShopScreens
          key={shop.id}
          data={result.data}
          screen={screen}
          role={shop.role}
          actor={session.actor}
        />
      </main>
      <Navigation key={shop.id} shop={result.data} />
    </>
  );
}
