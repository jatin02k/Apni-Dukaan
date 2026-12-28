import "server-only";
import { endpoint, parseSupabaseConfig } from "../supabase-config";

// Owner authentication and shop access stay on the server.
export const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.APP_URL?.startsWith("https://") ?? false,
};

export function supabaseConfig() {
  const { NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY } = process.env;
  return parseSupabaseConfig(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
}

export function callbackUrl(recovery: boolean) {
  const origin = endpoint.safeParse(process.env.APP_URL ?? "http://localhost:3000");
  if (!origin.success) return null;
  const url = new URL("/auth/confirm", origin.data);
  if (recovery) url.searchParams.set("flow", "recovery");
  return url.href;
}
