import { expect, it } from "vitest";
import { addItem, basket, productList, step } from "./counter";
import { canPost, command, type Product, type Snapshot } from "./domain";
import { newDraft, review } from "./review";

const bag: Product = {
  id: crypto.randomUUID(),
  name: "Rice · 30 kg",
  unit: "pack",
  packSize: "30 kg",
  stock: "5",
  purchasePrice: "120000",
  price: "150000",
  threshold: "2",
  revision: 1,
  frequent: 2,
};
const loose: Product = {
  ...bag,
  id: crypto.randomUUID(),
  name: "Rice",
  unit: "kg",
  packSize: null,
  price: "5551",
  frequent: 1,
};
const customer = crypto.randomUUID();
const shop: Snapshot = {
  shop: crypto.randomUUID(),
  today: "2027-01-02",
  totals: null,
  entries: [],
  products: [bag, loose],
  customers: [{ id: customer, name: "Kavita", balance: "200", phone: null }],
};

it("orders eligible frequent items, falls back to the catalogue and searches sizes", () => {
  const empty = { ...bag, id: crypto.randomUUID(), stock: "0" };
  const missing = { ...loose, id: crypto.randomUUID(), price: null };
  const products = [empty, bag, missing, loose];
  expect(productList(products, "")).toEqual({ frequent: [loose, bag], all: [empty, missing] });
  expect(productList(products, "30 RICE").all).toEqual([empty, bag]);
  expect(addItem([], empty)).toEqual([]);
  expect(addItem([], missing)).toEqual([]);
});

it("uses one line per selection, keeps decimals exact and requires a loose amount", () => {
  const draft = newDraft({ kind: "sale" });
  draft.lines = addItem(addItem(addItem([], bag), bag), loose);
  expect(draft.lines.map((l) => l.quantity)).toEqual(["2", ""]);
  expect(basket(draft, shop).total).toBeNull();
  expect(step("1.005", -1)).toBe("0.005");
  expect(step("1", -1)).toBe("1");
  draft.lines[1].quantity = "0.5";
  draft.fields = { settlement: "partial", received: "3000", customer };
  const totals = basket(draft, shop);
  expect(totals).toMatchObject({
    total: BigInt(302776),
    debt: BigInt(2776),
    balance: BigInt(2976),
  });
  expect(review(draft, shop).body).toMatchObject({
    total: String(totals.total),
    received: "300000",
    expected: "200",
  });
  draft.fields.received = "";
  expect(basket(draft, shop).debt).toBeNull();
  expect(() => review(draft, shop)).toThrow();
});

it("keeps stale prices, changed sizes and fractions of bags out of confirmation", () => {
  const draft = newDraft({ kind: "sale" });
  draft.fields.settlement = "paid";
  draft.lines = addItem([], bag);
  for (const patch of [{ packSize: "20 kg" }, { price: "145000" }, { stock: "0" }]) {
    expect(() => review(draft, { ...shop, products: [{ ...bag, ...patch }] })).toThrow();
  }
  draft.lines[0].quantity = "0.1";
  expect(() => review(draft, shop)).toThrow(/whole/);
});

it("configures owner-only pricing, normalizes bag size and suggests an editable purchase price", () => {
  const draft = newDraft({ kind: "product" });
  draft.fields = {
    name: "Rice",
    count: "0",
    price: "1500",
    purchasePrice: "1200",
    unit: "pack",
    size: "30.00",
    sizeUnit: "kg",
  };
  const { body } = review(draft, shop);
  expect(body).toMatchObject({ purchasePrice: "120000", packSize: "30 kg" });
  expect(canPost("employee", body)).toBe(false);
  for (const patch of [
    { unit: "kg" },
    { packSize: "0 kg" },
    { packSize: "1.5 pcs" },
    { purchasePrice: "0" },
  ])
    expect(command.safeParse({ ...body, ...patch }).success).toBe(false);
  const edit = newDraft({ kind: "edit_product", product: bag.id }, shop);
  expect(edit.fields).toMatchObject({ name: "Rice", size: "30", sizeUnit: "kg" });
  edit.fields.size = "20";
  expect(() => review(edit, shop)).toThrow(/separate/);
  const purchase = newDraft({ kind: "purchase", product: bag.id }, shop);
  expect(purchase.lines[0].price).toBe("1200.00");
  purchase.lines[0].price = "1199";
  purchase.lines[0].quantity = "2";
  expect(review(purchase, shop).body).toMatchObject({ total: "239800" });
  expect(bag.purchasePrice).toBe("120000");
});
