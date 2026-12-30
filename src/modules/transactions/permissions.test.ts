import { beforeEach, expect, it, vi } from "vitest";
import { history, post } from "./actions";
import { activityQuery, command, submission, type Entry } from "./domain";
import { inverseRows, reversible } from "./review";

const { session, commit } = vi.hoisted(() => ({ session: vi.fn(), commit: vi.fn() }));
vi.mock("@/lib/server/supabase", () => ({ currentShop: session }));
vi.mock("@/lib/server/posting", () => ({ commit }));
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
  const body = { kind: "expense", description: "Cart", total: "30" };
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
