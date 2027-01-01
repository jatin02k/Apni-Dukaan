import { expect, it } from "vitest";
import { submission, type Snapshot } from "../transactions/domain";
import { review } from "../transactions/review";
import { extraction, type Recognized } from "./proposal";
import { resolve } from "./resolve";

const shop: Snapshot = {
  shop: crypto.randomUUID(),
  today: "2026-12-28",
  entries: [],
  totals: { sales: "0", received: "0", credit: "0", purchases: "0", repayments: "0", expenses: "0" },
  products: ["Tea", "Tea 100g", "चावल"].map((name, index) => ({
    id: crypto.randomUUID(),
    name,
    unit: index < 2 ? "pack" : "kg",
    stock: "5",
    price: "2000",
    threshold: null,
  })),
  customers: ["Ravi", "Ravi", "Sunita Devi"].map((name) => ({
    id: crypto.randomUUID(),
    name,
    phone: null,
    balance: "10000",
  })),
};
const tea = { product: "tea", quantity: "2", unit: "pack", unitPrice: null } as const;
const sale = {
  kind: "sale",
  lines: [tea],
  customer: "Ravi",
  settlement: "credit",
  received: null,
} satisfies Recognized;
const rice = { product: "चावल", quantity: "0.5", unit: "kg", unitPrice: "61.50" } as const;

it("requires product, price and customer selection for an ambiguous udhar sale", () => {
  const { draft, questions } = resolve(sale, shop);
  expect(draft.lines[0]).toMatchObject({
    product: "",
    price: "",
    quantity: "2",
    candidates: shop.products.slice(0, 2).map((p) => p.id),
  });
  expect(draft.customerCandidates).toHaveLength(2);
  expect(draft.fields.customer).toBe("");
  expect(questions).toHaveLength(3);
  expect(() => review(draft, shop)).toThrow(/product/);
  draft.lines[0].product = shop.products[0].id;
  expect(() => review(draft, shop)).toThrow(/rupees/);
  draft.lines[0].price = "13";
  draft.lines[0].overrideReason = "Owner discount";
  expect(() => review(draft, shop)).toThrow(/customer/);
  draft.fields.customer = shop.customers[1].id;
  expect(review(draft, shop).body).toMatchObject({
    kind: "sale",
    total: "2600",
    received: "0",
    expected: "10000",
  });
});

it("resolves exact names and applies manual checks to a partial sale and changed stock", () => {
  const { draft, questions } = resolve(
    { ...sale, customer: "SUNITA  devi", settlement: "partial", received: "11.5", lines: [rice] },
    shop,
  );
  expect(questions).toEqual([]);
  draft.lines[0].overrideReason = "Owner discount";
  expect(review(draft, shop).body).toMatchObject({
    customer: shop.customers[2].id,
    total: "3075",
    received: "1150",
  });
  expect(() =>
    review(draft, { ...shop, products: shop.products.map((p) => ({ ...p, stock: "0" })) }),
  ).toThrow(/Insufficient/);
});

it("does not infer terms from amount, catalogue price, conflicting units or a missing name", () => {
  const { draft } = resolve(
    { ...sale, settlement: null, received: "2", customer: null, lines: [{ ...rice, unit: "pack" }] },
    shop,
  );
  expect(draft.fields).toMatchObject({ settlement: "", customer: "" });
  expect(draft.lines[0]).toMatchObject({ product: "", price: "", quantity: "" });
  const conflict = resolve({ ...sale, received: "100", lines: [rice] }, shop);
  conflict.draft.lines[0].overrideReason = "Owner discount";
  expect(() => review(conflict.draft, shop)).toThrow(/paid/);
});

it("leaves single partial names, unknown products, and fractional packs unresolved", () => {
  const { draft } = resolve(
    {
      ...sale,
      customer: "Sunita",
      lines: [
        { ...tea, product: "Tea 100g", quantity: "1.5" },
        { ...tea, product: "Milk" },
      ],
    },
    shop,
  );
  expect(draft.fields.customer).toBe("");
  expect(draft.customerCandidates).toHaveLength(1);
  expect(draft.lines[0].quantity).toBe("");
  expect(draft.lines[1].product).toBe("");
});

it("checks repayment balance and validates expense and purchase drafts", () => {
  const { draft } = resolve({ kind: "repayment", customer: "Sunita Devi", amount: "25" }, shop);
  expect(review(draft, shop).body).toMatchObject({
    kind: "repayment",
    total: "2500",
    expected: "10000",
  });
  draft.fields.amount = "101";
  expect(() => review(draft, shop)).toThrow();
  const purchase = resolve({ kind: "purchase", supplier: null, reference: null, lines: [rice] }, shop);
  expect(review(purchase.draft, shop).body).toMatchObject({ kind: "purchase", total: "3075" });
  const expense = resolve({ kind: "expense", description: null, amount: "0" }, shop);
  expect(expense.questions).toHaveLength(2);
  expect(() => review(expense.draft, shop)).toThrow();
});

it("rejects unexpected fields, missing properties, invalid numbers and unsupported commands", () => {
  for (const proposal of [
    { ...sale, customerId: crypto.randomUUID() },
    { ...sale, lines: [] },
    { ...sale, lines: [{ ...tea, quantity: "two" }] },
    { kind: "adjustment" },
    { kind: "repayment", amount: "30" },
    { kind: "expense", description: "fuel", amount: "-1" },
    { kind: "expense", description: "fuel", amount: "10.005" },
    { kind: "unrecognized", reason: "multiple", action: "save" },
  ])
    expect(extraction.safeParse({ proposal }).success).toBe(false);
});

it("accepts only explicitly confirmed, validated commands at the posting boundary", () => {
  const body = { kind: "expense", description: "Transport", total: "3000" };
  const input = { body, shop: shop.shop, key: crypto.randomUUID(), source: "voice" };
  expect(submission.safeParse(input).success).toBe(false);
  expect(submission.safeParse({ ...input, confirmed: false }).success).toBe(false);
  expect(submission.safeParse({ ...input, confirmed: true }).success).toBe(true);
  expect(submission.safeParse({ ...input, confirmed: true, body: sale }).success).toBe(false);
});
