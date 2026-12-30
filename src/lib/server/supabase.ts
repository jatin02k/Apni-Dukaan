import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { io } from "next/cache";
import { redirect } from "next/navigation";
import { role } from "@/modules/transactions/domain";
import { z } from "zod";
import { cookieOptions, supabaseConfig } from "./config";

export async function supabase(writable = false) {
  // Supabase reads the clock to check session expiry, including during partial prefetch.
  await io();
  const store = await cookies();
  const config = supabaseConfig();
  if (!config) throw new Error("Supabase is not configured.");
  return createServerClient(config.url, config.key, {
    cookieOptions,
    cookies: {
      getAll: () => store.getAll(),
      setAll(changes) {
        // Server Components cannot write. Proxy handles refresh before rendering.
        if (writable) {
          for (const { name, value, options } of changes) store.set(name, value, options);
        }
      },
    },
  });
}

async function verifiedSession(writable = false) {
  if (!supabaseConfig()) return null;
  const client = await supabase(writable);
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error && error.status && error.status >= 500) throw new Error("Authentication unavailable.");
  if (error || !user || user.is_anonymous || !user.email) return null;
  return { client, actor: user.id, email: user.email, confirmed: !!user.email_confirmed_at };
}

export async function ownerSession(writable = false) {
  return (await verifiedSession(writable)) ?? redirect("/auth");
}

export async function shopSession(writable = false) {
  const session = await verifiedSession(writable);
  if (!session) return null;
  // Membership RLS restricts this to zero or one shop. An error is not a new owner.
  const { data, error } = await session.client
    .from("shops")
    .select("id,name,shop_memberships!inner(role)")
    .maybeSingle();
  if (error) return { ...session, status: "unavailable" as const };
  const result = z
    .object({
      id: z.uuid(),
      name: z.string().min(1),
      shop_memberships: z.array(z.object({ role })).length(1),
    })
    .nullable()
    .safeParse(data);
  if (!result.success) return { ...session, status: "unavailable" as const };
  const row = result.data;
  const shop = row ? { id: row.id, name: row.name, role: row.shop_memberships[0].role } : null;
  return { ...session, status: "ready" as const, shop };
}

export async function currentShop() {
  return (await shopSession()) ?? redirect("/auth");
}
