import {
  amount,
  command,
  decimal,
  milli,
  paise,
  rupees,
  stockLabel,
  wholeUnit,
  type Kind,
  type Snapshot,
  type Command,
} from "./domain";

export type Start = { kind: Kind; product?: string; customer?: string };
export type Draft = {
  kind: Kind;
  fields: Record<string, string>;
  customerCandidates?: string[];
  lines: {
    product: string;
    price: string;
    quantity: string;
    candidates?: string[];
    spokenUnit?: string | null;
  }[];
};
export const emptyLine = { product: "", price: "", quantity: "" };
export function newDraft(start: Start): Draft {
  return {
    kind: start.kind,
    fields: { product: start.product ?? "", customer: start.customer ?? "" },
    lines: [emptyLine],
  };
}

export function customerLabel(c: Snapshot["customers"][number]) {
  return c.name + " · " + (c.phone || c.id.slice(0, 8));
}

export function readLine(line: Draft["lines"][number], shop: Snapshot) {
  const p = shop.products.find((item) => item.id === line.product);
  if (!p) throw new Error("Select a product.");
  const quantity = line.quantity.trim();
  if (
    !/^\d{1,15}(\.\d{1,3})?$/.test(quantity) ||
    milli(quantity) <= BigInt(0) ||
    !wholeUnit(p.unit, quantity)
  )
    throw new Error(
      p.unit === "kg" || p.unit === "litre"
        ? "Enter a positive quantity with up to 3 decimals."
        : "Enter a positive whole quantity.",
    );
  const item = { product: p.id, quantity, price: paise(line.price) };
  if (!amount(item)) throw new Error("Line amount must be at least ₹0.01.");
  return item;
}

export type Review = { body: Command; rows: [string, string][] };
export function review(draft: Draft, shop: Snapshot): Review {
  const { kind, fields: f } = draft;
  const rows: Review["rows"] = [];
  const customer = shop.customers.find((c) => c.id === f.customer);
  const product = shop.products.find((p) => p.id === f.product);
  let input;
  if (kind === "purchase" || kind === "sale") {
    const stock = new Map<string, bigint>();
    const lines = draft.lines.map((line, index) => {
      try {
        const item = readLine(line, shop);
        const p = shop.products.find((p) => p.id === item.product)!;
        const quantity = milli(item.quantity);
        stock.set(p.id, (stock.get(p.id) ?? BigInt(0)) + quantity);
        rows.push([
          index +
            1 +
            ". " +
            p.name +
            " · " +
            stockLabel(item.quantity, p.unit) +
            " × " +
            rupees(item.price),
          rupees(String(amount(item))),
        ]);
        return item;
      } catch (error) {
        throw new Error("Item " + (index + 1) + " — " + (error as Error).message);
      }
    });
    const total = String(lines.reduce((sum, item) => sum + amount(item), BigInt(0)));
    rows.push(["Total", rupees(total)]);
    for (const [id, qty] of stock) {
      const p = shop.products.find((p) => p.id === id)!;
      if (kind === "sale" && milli(p.stock) < qty)
        throw new Error("Insufficient stock for " + p.name + ". Check the count in Inventory.");
      rows.push([p.name + " stock", (kind === "sale" ? "−" : "+") + stockLabel(decimal(qty), p.unit)]);
    }
    if (kind === "purchase") {
      if (f.supplier) rows.push(["Supplier", f.supplier]);
      if (f.reference) rows.push(["Bill reference", f.reference]);
      input = {
        kind,
        lines,
        total,
        supplier: f.supplier || undefined,
        reference: f.reference || undefined,
      };
    } else {
      const settlement = f.settlement;
      if (!settlement) throw new Error("Choose how the customer paid.");
      const received =
        settlement === "paid" ? total : settlement === "credit" ? "0" : paise(f.received ?? "");
      const unpaid = BigInt(total) - BigInt(received);
      rows.push(["Received", rupees(received)], ["New udhar", rupees(String(unpaid))]);
      if (settlement !== "paid") {
        if (!customer) throw new Error("Select a customer for udhar.");
        rows.push(
          ["Customer", customerLabel(customer)],
          ["New balance", rupees(String(BigInt(customer.balance) + unpaid))],
        );
      }
      input = {
        kind,
        lines,
        total,
        settlement,
        received,
        ...(settlement === "paid" ? {} : { customer: customer?.id, expected: customer?.balance }),
      };
    }
  } else if (kind === "expense" || kind === "repayment") {
    const total = paise(f.amount ?? "");
    if (kind === "expense") {
      input = { kind, total, description: f.description };
      rows.push(["Expense", f.description]);
    } else {
      if (!customer) throw new Error("Select a customer.");
      input = { kind, total, customer: customer.id, expected: customer.balance };
      rows.push(
        ["Customer", customerLabel(customer)],
        ["Outstanding", rupees(customer.balance)],
        ["Remaining", rupees(String(BigInt(customer.balance) - BigInt(total)))],
      );
    }
    rows.push(["Amount", rupees(total)]);
  } else if (kind === "product") {
    const price = f.price ? paise(f.price) : undefined;
    input = {
      kind,
      name: f.name,
      unit: f.unit,
      count: f.count,
      price,
      threshold: f.threshold || undefined,
    };
    rows.push(
      ["Product", f.name],
      ["Opening stock", f.count + " " + f.unit],
      ["Selling price", price ? rupees(price) : "Unset"],
      ["Low stock at", f.threshold || "Off"],
    );
  } else if (kind === "customer") {
    const opening = f.opening ? paise(f.opening) : undefined;
    input = {
      kind,
      name: f.name,
      phone: f.phone || undefined,
      opening,
      reason: opening ? f.reason : undefined,
    };
    rows.push(["Customer", f.name]);
    if (f.phone) rows.push(["Phone", f.phone]);
    if (opening) rows.push(["Opening udhar", rupees(opening)], ["Reason", f.reason]);
  } else {
    if (!product) throw new Error("Choose a product.");
    input = { kind, product: product.id, count: f.count, expected: product.stock, reason: f.reason };
  }
  const checked = command.safeParse(input);
  if (!checked.success) throw new Error(checked.error.issues[0].message);
  const body = checked.data;
  if (body.kind === "adjustment" && product) {
    if (!wholeUnit(product.unit, body.count)) throw new Error("Use whole pieces or packs.");
    const delta = milli(body.count) - milli(body.expected);
    rows.push(
      ["Product", product.name],
      ["Count", body.expected + " → " + body.count],
      ["Adjustment", (delta > 0 ? "+" : "") + decimal(delta) + " " + product.unit],
      ["Reason", body.reason],
    );
  }
  return { body, rows };
}
