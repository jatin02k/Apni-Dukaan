import { Suspense } from "react";
import { redirect } from "next/navigation";
import { currentShop } from "@/lib/server/supabase";
import { OwnerForm } from "@/modules/auth/form";
import { ShopUnavailable } from "@/modules/auth/workspace";

export const metadata = { title: "Set up shop" };

export default function Onboarding() {
  return (
    <Suspense fallback={<main id="main" role="status" className="frame py-12">Checking your shop…</main>}>
      <OnboardingContent />
    </Suspense>
  );
}

async function OnboardingContent() {
  const session = await currentShop();
  if (session.status === "unavailable") return <ShopUnavailable />;
  if (session.shop) redirect("/");
  return <OwnerForm mode="onboard" />;
}
