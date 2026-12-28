import { Suspense } from "react";
import { notFound } from "next/navigation";
import { io } from "next/cache";
import { Header, Navigation } from "@/modules/shop/shell";
import { lowStock, shop } from "@/modules/shop/data";
import { Home } from "@/modules/shop/home";
import { Activity, Inventory, Udhar } from "@/modules/shop/screens";
import { Loading, Screen } from "@/modules/shop/ui";

export const metadata = { title: "Sample shop", robots: { index: false } };

export default function Preview(props: PageProps<"/preview/[[...screen]]">) {
  return <Suspense fallback={<Loading />}><PreviewContent {...props} /></Suspense>;
}

async function PreviewContent({ params }: PageProps<"/preview/[[...screen]]">) {
  await io();
  if (process.env.NODE_ENV !== "development" && process.env.KIRANA_PREVIEW !== "1") notFound();
  const { screen = [] } = await params;
  const name = screen.join("/");
  const view = name === "" ? <Home /> : name === "inventory" ? <Inventory /> :
    name === "udhar" ? <Udhar /> : name === "activity" ? <Activity /> : notFound();
  return <>
    <Header shop={shop} alerts={lowStock.length} />
    <main id="main" tabIndex={-1} className="frame outline-none">
      <Screen name={name || "shop data"}>{view}</Screen>
    </main>
    <Navigation preview />
  </>;
}
