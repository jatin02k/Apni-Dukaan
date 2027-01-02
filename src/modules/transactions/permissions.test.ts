import { beforeEach, expect, it, vi } from "vitest";
import { history, post } from "./actions";
import { activityQuery, command, submission, type Entry } from "./domain";
import { inverseRows, reversible } from "./review";

const { session, commit, salePrices } = vi.hoisted(() => ({
  session: vi.fn(),
  commit: vi.fn(),
  salePrices: vi.fn(),
}));
vi.mock("@/lib/server/supabase", () => ({ currentShop: session }));
vi.mock("@/lib/server/posting", () => ({ commit, salePrices }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
const shop = crypto.randomUUID(),
  actor = crypto.randomUUID(),
  original = crypto.randomUUID();
const base = { shop, key: crypto.randomUUID(), source: "manual", confirmed: true };
const reversal = { kind: "reversal", original, reason: "Duplicate entry" };

beforeEach(() => {
  vi.clearAllMocks();
  session.mockResolvedValue({ status: "ready", shop: { id: shop, role: "employee" }, actor });
});

it("blocks forged owner submissions and cross-account history before database access", async () => {
  for (const body of [
    reversal,
    { kind: "product", name: "Tea", unit: "pack", count: "1" },
    { kind: "edit_product", product: original, name: "Tea", revision: 0, price: "10" },
    { kind: "purchase", lines: [{ product: original, quantity: "1", price: "100" }], total: "100" },
    { kind: "expense", description: "Transport", total: "100" },
    { kind: "adjustment", product: original, count: "0", expected: "1", reason: "Lost" },
    { kind: "opening_debt", customer: original, opening: "10", reason: "Existing" },
    { kind: "customer", name: "Ravi", opening: "10", reason: "Existing" },
    {
      kind: "sale",
      lines: [
        { product: original, quantity: "1", price: "1", listedPrice: "100", overrideReason: "Discount" },
      ],
      total: "1",
      received: "1",
      settlement: "paid",
    },
    { kind: "invite", email: "staff@example.invalid", name: "Name" },
    { kind: "cancel_invite", invite: original },
    { kind: "revoke_employee", invite: original },
  ]) {
    expect((await post({ ...base, body })).status).toBe("invalid");
  }
  expect(await history({ shop, actor: original, offset: 0 })).toBeNull();
  expect(commit).not.toHaveBeenCalled();
});
it("passes verified employee identity for ordinary manual posts and rejects role injection", async () => {
  const body = { kind: "customer", name: "Mira" };
  commit.mockResolvedValue(original);
  expect((await post({ ...base, body, role: "owner" })).status).toBe("invalid");
  expect(await post({ ...base, body })).toEqual({ status: "saved", receipt: original });
  expect(commit).toHaveBeenCalledExactlyOnceWith(actor, { ...base, body });
});
it("requires a reason and explicit manual confirmation for reversals", () => {
  expect(command.safeParse({ ...reversal, reason: "  " }).success).toBe(false);
  for (const input of [
    { source: "voice" },
    { confirmed: false },
    { body: { ...reversal, total: "500" } },
  ])
    expect(submission.safeParse({ ...base, body: reversal, ...input }).success).toBe(false);
  expect(activityQuery.safeParse({ shop, offset: 0, day: "2026-02-30" }).success).toBe(false);
  expect(activityQuery.safeParse({ shop, offset: 0, source: "ai" }).success).toBe(false);
});
it("previews exact inverse sales, stock, receipts and credit effects once", () => {
  const sale: Entry = {
    id: original,
    actor,
    actorName: "Meena",
    kind: "sale",
    at: "2026-12-28T08:00:00Z",
    source: "voice",
    total: "7500",
    received: "2500",
    debt: "5000",
    quantity: null,
    unit: null,
    name: "Prem",
    phone: null,
    reason: null,
    reference: null,
    original: null,
    reversedBy: null,
    details: {},
    lines: [{ name: "Tea", unit: "pack", quantity: "5", price: "1500", amount: "7500" }],
  };
  expect(inverseRows(sale).map((r) => r[1])).toEqual(
    expect.arrayContaining(["−₹75", "−₹25", "−₹50", "+5 packs"]),
  );
  expect(reversible({ ...sale, reversedBy: shop })).toBe(false);
  expect(reversible({ ...sale, kind: "reversal" })).toBe(false);
});

it("checks both price fields against the shop for manual and voice posts", async () => {
  const body = {
    kind: "sale",
    settlement: "paid",
    total: "1",
    received: "1",
    lines: [{ product: original, quantity: "1", price: "1", listedPrice: "1" }],
  };
  salePrices.mockResolvedValue({ prices: { [original]: "100" } });
  for (const source of ["manual", "voice"]) {
    expect((await post({ ...base, source, body })).status).toBe("invalid");
    expect(
      (await post({ ...base, source, body: { kind: "expense", total: "100", description: "Van" } }))
        .status,
    ).toBe("invalid");
  }
  expect((await post({ ...base, shop: crypto.randomUUID(), body })).status).toBe("invalid");
  expect(salePrices).toHaveBeenCalledTimes(2);
  expect(commit).not.toHaveBeenCalled();
  salePrices.mockResolvedValue({ prices: { [original]: "1" } });
  commit.mockResolvedValue(original);
  expect((await post({ ...base, body })).status).toBe("saved");
  salePrices.mockResolvedValue({ retry: true });
  expect((await post({ ...base, body })).status).toBe("saved");
});
it("requires an explicit override reason and preserves reviewed list price", () => {
  const body = { kind: "sale", settlement: "paid", total: "1", received: "1" };
  const line = { product: original, quantity: "1", price: "1", listedPrice: "100" };
  for (const overrideReason of ["  ", undefined])
    expect(command.safeParse({ ...body, lines: [{ ...line, overrideReason }] }).success).toBe(false);
  expect(command.parse({ ...body, lines: [{ ...line, overrideReason: "Wholesale" }] })).toMatchObject({
    lines: [line],
  });
});

it("distinguishes preflight and TLS failures from an uncertain commit without logging payloads", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const input = {
    ...base,
    body: {
      kind: "sale",
      settlement: "paid",
      received: "3000",
      total: "3000",
      lines: [{ product: original, quantity: "2", price: "1500", listedPrice: "1500", packSize: null }],
    },
  };
  const tls = Object.assign(new Error("sensitive payload"), { code: "SELF_SIGNED_CERT_IN_CHAIN" });
  try {
    salePrices.mockRejectedValueOnce(tls);
    expect(await post(input)).toMatchObject({
      status: "unavailable",
      message: expect.stringMatching(/certificate/),
    });
    salePrices.mockRejectedValueOnce(new Error("sensitive payload"));
    expect(await post(input)).toMatchObject({
      status: "unavailable",
      message: expect.stringMatching(/prices/),
    });
    expect(commit).not.toHaveBeenCalled();
    salePrices.mockResolvedValue({ prices: { [original]: "1500" } });
    commit.mockRejectedValueOnce(tls);
    expect(await post(input)).toMatchObject({ status: "unavailable" });
    commit.mockRejectedValueOnce(Object.assign(new Error("sensitive payload"), { code: "ECONNRESET" }));
    expect(await post(input)).toEqual({ status: "unknown" });
    expect(log).toHaveBeenCalledWith("Database request failed", { stage: "quote", code: tls.code });
    expect(JSON.stringify(log.mock.calls)).not.toMatch(/sensitive payload|3000/);
    salePrices.mockResolvedValueOnce({ retry: true });
    commit.mockResolvedValueOnce(original);
    expect(await post(input)).toEqual({ status: "saved", receipt: original });
    expect(commit).toHaveBeenLastCalledWith(actor, input);
  } finally {
    log.mockRestore();
  }
});
