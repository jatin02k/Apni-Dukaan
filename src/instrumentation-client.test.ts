import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules();
});

it("removes only the extension marker on initial development controls", async () => {
  vi.stubEnv("NODE_ENV", "development");
  const control = { matches: () => true, removeAttribute: vi.fn() };
  const querySelectorAll = vi.fn(() => [control]);
  vi.stubGlobal("document", { readyState: "complete", querySelectorAll });
  await import("./instrumentation-client");
  expect(querySelectorAll).toHaveBeenCalledWith(":is(button, input, select, textarea)[fdprocessedid]");
  expect(control.removeAttribute).toHaveBeenCalledExactlyOnceWith("fdprocessedid");
});

it("leaves the production DOM untouched", async () => {
  vi.stubEnv("NODE_ENV", "production");
  const querySelectorAll = vi.fn();
  vi.stubGlobal("document", { querySelectorAll });
  await import("./instrumentation-client");
  expect(querySelectorAll).not.toHaveBeenCalled();
});
