import { redirect } from "next/navigation";
import { supabase } from "@/lib/server/supabase";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const code = params.get("code");
  if (code && code.length <= 2048) {
    const client = await supabase(true);
    const { error } = await client.auth.exchangeCodeForSession(code);
    if (!error) redirect(params.get("flow") === "recovery" ? "/auth?mode=reset" : "/");
  }
  redirect("/auth?expired=1");
}
