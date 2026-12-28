import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ownerSession, supabase } from "@/lib/server/supabase";
import { supabaseConfig } from "@/lib/server/config";
import { OwnerForm } from "@/modules/auth/form";

export const metadata = { title: "Owner access" };

export default function Auth(props: PageProps<"/auth">) {
  return (
    <Suspense fallback={<main id="main" role="status" className="frame py-12">Checking your session…</main>}>
      <AuthContent {...props} />
    </Suspense>
  );
}

async function AuthContent({ searchParams }: PageProps<"/auth">) {
  const { mode, expired } = await searchParams;
  if (!supabaseConfig()) return <main id="main" className="frame py-12" role="alert">Owner access needs Supabase configuration.</main>;
  if (mode === "reset") {
    await ownerSession();
    return <OwnerForm mode="reset" />;
  }
  const client = await supabase();
  const { data: { user } } = await client.auth.getUser();
  if (user?.email && !user.is_anonymous) redirect("/");
  const view = mode === "signup" || mode === "forgot" ? mode : "login";
  return <OwnerForm key={view} mode={view} expired={expired === "1"} />;
}
