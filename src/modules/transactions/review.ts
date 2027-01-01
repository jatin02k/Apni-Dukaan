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
  type Entry,
  type Snapshot,
  type Command,
} from "./domain";

export type Start = {
  kind: Kind;
  product?: string;
  customer?: string;
  original?: Entry;
  invite?: string;
};
export type Draft = {
  kind: Kind;
  original?: Entry;
  fields: Record<string, string>;
  customerCandidates?: string[];
  lines: {
    product: string;
    price: string;
    overrideReason?: string;
    listedPrice?: string;
    quantity: string;
    candidates?: string[];
    spokenUnit?: string | null;
  }[];
};
export const emptyLine = { product: "", price: "", quantity: "" };
export function newDraft(start: Start, shop?: Snapshot): Draft {
  const fields: Record<string, string> = {
    product: start.product ?? "",
    customer: start.customer ?? "",
    invite: start.invite ?? "",
  };
  if (start.kind === "edit_product") {
    const p = shop?.products.find((p) => p.id === start.product);
    if (p && p.revision !== undefined) {
      const price = p.price?.padStart(3, "0");
      Object.assign(fields, {
        name: p.name,
        revision: String(p.revision),
        price: price ? price.slice(0, -2) + "." + price.slice(-2) : "",
        threshold: p.threshold ?? "",
      });
    }
  }
  return {
    kind: start.kind,
    fields,
    original: start.original,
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

export function reversible(e: Entry) {
  return (
    !e.reversedBy &&
    (["sale", "purchase", "expense", "repayment", "opening_debt", "stock_correction"].includes(e.kind) ||
      (e.kind === "opening_stock" && e.quantity !== null && milli(e.quantity) > BigInt(0)))
  );
}

export function inverseRows(e: Entry): [string, string][] {
  if (!reversible(e)) throw new Error("This entry cannot be reversed.");
  const rows: [string, string][] = [
    ["Original", e.kind.replaceAll("_", " ") + (e.name ? " · " + e.name : "")],
    ["Receipt", e.id],
  ];
  if (e.total && e.kind !== "opening_debt")
    rows.push(["Today’s " + e.kind + " adjustment", rupees(String(-BigInt(e.total)))]);
  if (e.received) rows.push(["Received adjustment", rupees(String(-BigInt(e.received)))]);
  if (e.debt) rows.push(["Udhar change", rupees(String(-BigInt(e.debt)))]);
  if (e.lines.length) {
    e.lines.forEach((line, i) =>
      rows.push([
        i + 1 + ". " + line.name + " stock",
        (e.kind === "sale" ? "+" : "−") + stockLabel(line.quantity, line.unit),
      ]),
    );
  } else if (e.quantity && e.unit) {
    const qty = -milli(e.quantity);
    rows.push(["Stock change", (qty > 0 ? "+" : "") + stockLabel(decimal(qty), e.unit)]);
  }
  return rows;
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
        if (kind === "sale") {
          if (!p.price) throw new Error("Ask the owner to set a selling price first.");
          if (line.listedPrice && line.listedPrice !== p.price)
            throw new Error("Price changed. Select the product again.");
          if (p.price !== item.price) {
            if (!shop.totals) throw new Error("Use the listed price.");
            if (!line.overrideReason?.trim())
              throw new Error("Give a reason for changing the selling price.");
            rows.push(["Listed price", rupees(p.price)], ["Reason", line.overrideReason]);
          }
          return {
            ...item,
            listedPrice: p.price,
            ...(p.price !== item.price ? { overrideReason: line.overrideReason } : {}),
          };
        }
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
        if (customer.balance === null) throw new Error("Check the customer balance first.");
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
      if (customer.balance === null) throw new Error("Check the customer balance first.");
      input = { kind, total, customer: customer.id, expected: customer.balance };
      rows.push(
        ["Customer", customerLabel(customer)],
        ["Outstanding", rupees(customer.balance)],
        ["Remaining", rupees(String(BigInt(customer.balance) - BigInt(total)))],
      );
    }
    rows.push(["Amount", rupees(total)]);
  } else if (kind === "invite") {
    input = { kind, name: f.name, email: f.email?.trim() };
    rows.push(
      ["Employee", f.name],
      ["Account", f.email],
      ["Access", "Daily operations and personal history"],
      ["Expires", "7 days"],
    );
  } else if (kind === "cancel_invite" || kind === "revoke_employee") {
    const record = shop.team?.find((i) => i.id === f.invite);
    if (!record) throw new Error("Employee unavailable.");
    input = { kind, invite: record.id };
    rows.push(
      ["Employee", record.name],
      ["Account", record.email],
      ["Action", kind === "cancel_invite" ? "Cancel invitation" : "Revoke shop access"],
    );
  } else if (kind === "reversal") {
    if (!draft.original) throw new Error("Select an entry.");
    input = { kind, original: draft.original.id, reason: f.reason };
    rows.push(...inverseRows(draft.original), ["Reason", f.reason]);
  } else if (kind === "opening_debt") {
    if (!customer || customer.balance === null || customer.hasOpening)
      throw new Error("Check this customer’s opening udhar.");
    const opening = paise(f.opening ?? "");
    input = { kind, customer: customer.id, opening, reason: f.reason };
    rows.push(
      ["Customer", customerLabel(customer)],
      ["Opening udhar", rupees(opening)],
      ["New balance", rupees(String(BigInt(customer.balance) + BigInt(opening)))],
      ["Reason", f.reason],
    );
  } else if (kind === "edit_product") {
    if (!product || Number(f.revision) !== product.revision)
      throw new Error("Reopen the product for its latest details.");
    const price = f.price ? paise(f.price) : undefined;
    input = {
      kind,
      product: product.id,
      revision: product.revision,
      name: f.name,
      price,
      threshold: f.threshold || undefined,
    };
    rows.push(
      ["Name", product.name + " → " + f.name],
      [
        "Selling price",
        (product.price ? rupees(product.price) : "Unset") + " → " + (price ? rupees(price) : "Unset"),
      ],
      ["Low stock at", (product.threshold ?? "Off") + " → " + (f.threshold || "Off")],
      ["Unit", product.unit],
    );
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
  if (
    body.kind === "edit_product" &&
    product &&
    body.threshold &&
    !wholeUnit(product.unit, body.threshold)
  )
    throw new Error("Use whole pieces or packs.");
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
