import { amount, decimal, milli, paise, type Product, type Snapshot } from "./domain";
import { priceInput, readLine, type Draft } from "./review";

type Line = Draft["lines"][number];

export function productList(products: Product[], query: string) {
  const words = query.toLowerCase().trim().split(/\s+/);
  const frequent = products
    .filter((p) => p.frequent && p.price && milli(p.stock) > BigInt(0))
    .sort((a, b) => a.frequent! - b.frequent!);
  const all = products.filter((p) => {
    const text = (p.name + " " + p.unit).toLowerCase();
    return words.every((word) => text.includes(word));
  });
  if (query.trim()) return { frequent: [], all };
  return { frequent, all: all.filter((p) => !frequent.includes(p)) };
}

export function step(value: string, direction: 1 | -1) {
  if (!value && direction === 1) return "1";
  if (!/^\d{1,15}([.]\d{1,3})?$/.test(value)) return value;
  const next = milli(value) + BigInt(direction * 1000);
  return next > BigInt(0) ? decimal(next) : value;
}

export function addItem(lines: Line[], p: Product): Line[] {
  if (!p.price || milli(p.stock) <= BigInt(0)) return lines;
  if (lines.some((l) => l.product === p.id))
    return lines.map((l) => (l.product === p.id ? { ...l, quantity: step(l.quantity, 1) } : l));
  if (lines.length >= 100) return lines;
  return [
    ...lines,
    {
      product: p.id,
      price: priceInput(p.price),
      listedPrice: p.price,
      packSize: p.packSize ?? null,
      quantity: p.unit === "piece" || p.unit === "pack" ? "1" : "",
    },
  ];
}

export function basket(draft: Draft, shop: Snapshot) {
  const items = draft.lines.map((line) => {
    try {
      const item = readLine(line, shop);
      const product = shop.products.find((p) => p.id === line.product)!;
      return {
        subtotal: amount(item),
        price: item.price,
        left: milli(product.stock) - milli(item.quantity),
      };
    } catch {
      return null;
    }
  });
  const total = items.some((i) => !i) ? null : items.reduce((sum, i) => sum + i!.subtotal, BigInt(0));
  const { settlement, received, customer } = draft.fields;
  let debt = null,
    balance = null;
  if (total !== null && (settlement === "credit" || settlement === "partial")) {
    try {
      const paid = settlement === "credit" ? BigInt(0) : BigInt(paise(received ?? ""));
      if (paid < total && (settlement === "credit" || paid > 0)) {
        debt = total - paid;
        const existing = shop.customers.find((c) => c.id === customer)?.balance;
        if (existing != null) balance = BigInt(existing) + debt;
      }
    } catch {
      // Never substitute zero for a missing or invalid partial receipt.
    }
  }
  return { items, total, debt, balance };
}
