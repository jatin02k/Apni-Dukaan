import { Suspense } from "react";
import { redirect } from "next/navigation";
import { currentShop } from "@/lib/server/supabase";
import { pendingInvites } from "@/lib/server/posting";
import { pendingInvitations } from "@/modules/transactions/domain";
import { OwnerForm } from "@/modules/auth/form";
import { ShopUnavailable } from "@/modules/auth/workspace";

export const metadata = { title: "Set up shop" };

export default function Onboarding() {
  return (
    <Suspense
      fallback={
        <main id="main" role="status" className="frame py-12">
          Checking your shop…
        </main>
      }
    >
      <OnboardingContent />
    </Suspense>
  );
}

async function OnboardingContent() {
  const session = await currentShop();
  if (session.status === "unavailable") return <ShopUnavailable />;
  if (session.shop) redirect("/");
  const pending = pendingInvitations.safeParse(
    session.confirmed ? await pendingInvites(session.email).catch(() => null) : null,
  );
  return <OwnerForm mode="onboard" invites={pending.success ? pending.data : null} />;
}
