import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3210";

export default defineConfig({
  testDir: "./tests",
  use: { baseURL },
  projects: [
    { name: "mobile", use: { viewport: { width: 360, height: 800 }, isMobile: true, hasTouch: true } },
    { name: "tablet", use: { viewport: { width: 800, height: 1024 } } },
    { name: "desktop", use: { viewport: { width: 1366, height: 900 } } },
  ],
  webServer: [{
    command: "node tests/supabase-fixture.mjs",
    url: "http://127.0.0.1:3211",
  }, {
    env: {
      NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:3211",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
      APP_URL: baseURL,
      APNI_DUKAAN_GEMINI_KEY: "",
      GOOGLE_GENERATIVE_AI_API_KEY: "",
      KIRANA_PREVIEW: "1",
      KIRANA_DATABASE_URL: process.env.KIRANA_TEST_SOCKET ? "postgres://kirana_app@localhost/postgres" : "",
      KIRANA_TEST_SOCKET: process.env.KIRANA_TEST_SOCKET ?? "",
    },
    command: `npm run ${process.env.KIRANA_TEST_DEV === "1" ? "dev" : "start"} -- --hostname 127.0.0.1 --port 3210`,
    url: baseURL,
  }],
});
