import { expect, it } from "vitest";
import { amount, command, decimal, isLow, milli, paise, rupees } from "./domain";
import { newDraft, review } from "./review";

const id = "00000000-0000-4000-8000-000000000001";
const product = {
  id,
  name: "Sugar",
  unit: "kg" as const,
  stock: "0.5",
  threshold: "0.500",
  price: "15",
};
const shop = {
  shop: id,
  products: [product],
  customers: [{ id, name: "Test buyer", balance: "5000", phone: null }],
  entries: [],
  today: "2026-12-28",
  totals: { sales: "0", expenses: "0", purchases: "0", credit: "0", received: "0", repayments: "0" },
};

it("handles paise and Indian digit grouping without losing integer precision", () => {
  expect(paise("90071992547409.93")).toBe("9007199254740993");
  expect(rupees("123456789")).toBe("₹12,34,567.89");
  expect(rupees("-1")).toBe("−₹0.01");
  for (const value of ["", "-1", "0.001", "12abc", "1e2", "92233720368547758.08"])
    expect(() => paise(value)).toThrow();
});
it("rounds each half-paisa up and compares exact quantities", () => {
  expect(amount({ product: id, price: "15", quantity: "0.5" })).toBe(BigInt(8));
  expect(decimal(milli("0.01") - milli("0.011"))).toBe("-0.001");
  expect(isLow(product)).toBe(true);
  expect(isLow({ ...product, threshold: null })).toBe(false);
  expect(isLow({ ...product, threshold: "0", stock: "0" })).toBe(true);
});
it("rejects invalid lines, count precision and changed totals", () => {
  const item = { product: id, price: "15", quantity: "0.5" };
  const input = { kind: "purchase", lines: [item, item], total: "16" };
  expect(command.safeParse(input).success).toBe(true);
  expect(command.safeParse({ ...input, total: "15" }).success).toBe(false);
  for (const quantity of ["0", "0.001", "0.1111", "-1", "NaN", ""]) {
    expect(command.safeParse({ ...input, lines: [{ ...item, quantity }] }).success).toBe(false);
  }
  expect(command.safeParse({ kind: "product", unit: "pack", count: "1.5", name: "Tea" }).success).toBe(
    false,
  );
});
it("checks total stock across repeated lines", () => {
  const line = { product: id, price: "0.15", quantity: "0.3" };
  expect(() =>
    review({ ...newDraft({ kind: "sale" }), fields: { settlement: "paid" }, lines: [line, line] }, shop),
  ).toThrow(/Insufficient/);
});
it("requires explicit paid, partial or full udhar settlement", () => {
  const draft = {
    ...newDraft({ kind: "sale" }),
    lines: [{ product: id, price: "150", overrideReason: "Wholesale", quantity: "0.5" }],
  };
  expect(() => review(draft, shop)).toThrow(/paid/);
  expect(review({ ...draft, fields: { settlement: "paid" } }, shop).body).toMatchObject({
    received: "7500",
  });
  expect(() => review({ ...draft, fields: { settlement: "credit" } }, shop)).toThrow(/customer/);
  expect(review({ ...draft, fields: { settlement: "credit", customer: id } }, shop).body).toMatchObject({
    received: "0",
    customer: id,
  });
  for (const received of ["0", "75", "80"]) {
    expect(() =>
      review({ ...draft, fields: { settlement: "partial", received, customer: id } }, shop),
    ).toThrow();
  }
});
it("keeps partial repayments independent of sales and rejects excess payment", () => {
  const draft = newDraft({ kind: "repayment", customer: id });
  expect(review({ ...draft, fields: { customer: id, amount: "20" } }, shop).rows).toContainEqual([
    "Remaining",
    "₹30",
  ]);
  expect(() => review({ ...draft, fields: { customer: id, amount: "51" } }, shop)).toThrow(/exceeds/);
});
it("rejects extra identity fields, invalid amounts and unchanged adjustments", () => {
  expect(
    command.safeParse({ kind: "expense", total: "100", description: "Test", actor: id }).success,
  ).toBe(false);
  expect(command.safeParse({ kind: "expense", total: "0", description: "Test" }).success).toBe(false);
  expect(
    command.safeParse({
      kind: "adjustment",
      expected: "0.100",
      count: "0.1",
      product: id,
      reason: "Test",
    }).success,
  ).toBe(false);
});
