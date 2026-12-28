import { supabase } from "@/lib/server/supabase";

// A full document navigation drops the previous owner's in-memory router tree.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (!origin || !URL.canParse(origin) || new URL(origin).host !== request.headers.get("host") ||
    (request.headers.has("sec-fetch-site") && request.headers.get("sec-fetch-site") !== "same-origin")) {
    return new Response("Invalid origin", { status: 403 });
  }
  const client = await supabase(true);
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) return new Response("Sign-out failed. Please go back and retry.", { status: 503 });
  return new Response(null, {
    status: 303,
    headers: { Location: "/auth", "Cache-Control": "private, no-store" },
  });
}
