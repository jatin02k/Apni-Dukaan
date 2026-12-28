import { z } from "zod";

export const endpoint = z.url({ protocol: /^https?$/ }).pipe(z.string().refine((value) => {
  const url = new URL(value);
  return !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash &&
    (url.protocol === "https:" || ["localhost", "127.0.0.1"].includes(url.hostname));
}));

const publicConfig = z.object({
  url: endpoint,
  key: z.string().regex(/^sb_publishable_[A-Za-z0-9_-]+$/),
});

export function parseSupabaseConfig(url?: string, key?: string) {
  const result = publicConfig.safeParse({ url, key });
  return result.success ? result.data : null;
}
