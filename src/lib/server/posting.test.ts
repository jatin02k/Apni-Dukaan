import { afterEach, expect, it, vi } from "vitest";

const { connect, exists, read } = vi.hoisted(() => ({
  connect: vi.fn(() => async () => [{ invites: [] }]),
  exists: vi.fn(),
  read: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("postgres", () => ({ default: connect }));
vi.mock("node:fs", () => ({ existsSync: exists, readFileSync: read }));

afterEach(() => {
  vi.resetModules();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

async function open(host = "pool.example.invalid") {
  vi.stubEnv("KIRANA_DATABASE_URL", "postgresql://kirana_app@" + host + "/postgres");
  vi.stubEnv("KIRANA_TEST_SOCKET", "");
  const { pendingInvites } = await import("./posting");
  await pendingInvites("fixture@example.invalid");
}

it("loads the local CA bundle for the verified database connection", async () => {
  vi.stubEnv("KIRANA_DATABASE_CA", "");
  exists.mockReturnValue(true);
  read.mockReturnValue("test bundle");
  await open();
  expect(read).toHaveBeenCalledWith(expect.stringMatching(/supabase-ca\.pem$/), "utf8");
  expect(connect).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ ssl: { rejectUnauthorized: true, ca: "test bundle" }, prepare: false }),
  );
});

it("accepts a server-provided PEM without reading a local file", async () => {
  vi.stubEnv("KIRANA_DATABASE_CA", "first\\nsecond");
  await open();
  expect(read).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ ssl: { rejectUnauthorized: true, ca: "first\nsecond" } }),
  );
});

it("keeps certificate checks on even without a custom trust bundle", async () => {
  vi.stubEnv("KIRANA_DATABASE_CA", "");
  exists.mockReturnValue(false);
  await open();
  expect(connect).toHaveBeenCalledWith(
    expect.any(String),
    expect.objectContaining({ ssl: { rejectUnauthorized: true } }),
  );
});

it("keeps disposable loopback connections independent of hosted certificates", async () => {
  await open("localhost");
  expect(read).not.toHaveBeenCalled();
  expect(connect).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ ssl: false }));
});
