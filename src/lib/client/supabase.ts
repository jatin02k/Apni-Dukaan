"use client";

import { createBrowserClient } from "@supabase/ssr";
import { parseSupabaseConfig } from "../supabase-config";

// Public requests only. Owner cookies are HTTP-only and refreshed by Proxy.
export function browserSupabase() {
  const config = parseSupabaseConfig(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
  if (!config) throw new Error("Supabase is not configured.");
  return createBrowserClient(config.url, config.key, {
    auth: {
      autoRefreshToken: false,
      detectSessionInUrl: false,
      persistSession: false,
    },
  });
}
