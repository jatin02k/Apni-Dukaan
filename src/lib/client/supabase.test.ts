import { afterEach, expect, it, vi } from "vitest";
import { browserSupabase } from "./supabase";

afterEach(() => {
  vi.unstubAllEnvs();
});

it("creates a public client without an owner session", async () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54321");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture");
  const client = browserSupabase();
  expect((await client.auth.getSession()).data.session).toBeNull();
});

it.each([
  ["invalid", "sb_publishable_fixture"],
  ["http://example.invalid", "sb_publishable_fixture"],
  ["https://example.invalid", "sb_secret_fixture"],
  ["https://example.invalid", undefined],
])("rejects invalid public settings for %s", (url, key) => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", key);
  expect(browserSupabase).toThrow("Supabase is not configured.");
});
