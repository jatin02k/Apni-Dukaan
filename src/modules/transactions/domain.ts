import { z } from "zod";

const zero = BigInt(0);
const max = BigInt("9223372036854775807");
const scale = BigInt(1000);
const units = z.enum(["piece", "pack", "kg", "litre"]);
const positive = z
  .string()
  .regex(/^[1-9]\d{0,18}$/, "Enter a positive amount.")
  .refine((v) => !/^\d{1,19}$/.test(v) || BigInt(v) <= max, "Amount is too large.");
const quantity = z
  .string()
  .regex(/^\d{1,15}(\.\d{1,3})?$/, "Use up to 3 decimal places.")
  .transform((v) => decimal(milli(v)));
const label = z.string().trim().min(1, "Enter a value.").max(120);
const note = z.string().trim().min(1, "Enter a reason or description.").max(240);
const balance = z.string().regex(/^\d{1,30}$/);
const id = z.uuid("Select a record.");
// Pack sizes are labels. Ledger quantities always use the fixed selling unit.
export const sizeUnits = ["kg", "g", "litre", "ml", "pcs"] as const;
const packSize = z
  .string()
  .regex(
    /^([1-9][0-9]{0,8} pcs|([1-9][0-9]{0,8}([.][0-9]{0,2}[1-9])?|0[.][0-9]{0,2}[1-9]) (g|kg|ml|litre))$/,
    "Enter a positive pack size. Pieces must be whole.",
  );
const settings = {
  name: label,
  threshold: quantity.optional(),
  price: positive.optional(),
  purchasePrice: positive.nullish(),
  packSize: packSize.nullish(),
};
const line = z.strictObject({
  product: id,
  quantity,
  price: positive,
  packSize: packSize.nullish(),
});
const saleLine = line
  .extend({ listedPrice: positive, overrideReason: note.optional() })
  .refine(
    (item) => (item.price !== item.listedPrice) === !!item.overrideReason,
    "A different price requires an owner’s reason.",
  );
const order = { lines: z.array(line).min(1).max(100), total: positive };

export function paise(input: string) {
  const value = input.trim();
  if (!/^\d{1,17}(\.\d{1,2})?$/.test(value))
    throw new Error("Enter rupees with up to two decimal places.");
  const [whole, fraction = ""] = value.split(".");
  const result = BigInt(whole + fraction.padEnd(2, "0"));
  if (result > max) throw new Error("Amount is too large.");
  return String(result);
}

export function rupees(value: string) {
  const digits = value.replace(/^-/, "").padStart(3, "0");
  const fraction = digits.slice(-2);
  return (
    (value.startsWith("-") ? "−" : "") +
    "₹" +
    BigInt(digits.slice(0, -2)).toLocaleString("en-IN") +
    (fraction === "00" ? "" : "." + fraction)
  );
}

export function milli(value: string) {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(3, "0"));
}

export function decimal(value: bigint) {
  const digits = String(value).replace(/^-/, "").padStart(4, "0");
  const fraction = digits.slice(-3).replace(/0+$/, "");
  return (value < zero ? "-" : "") + digits.slice(0, -3) + (fraction ? "." + fraction : "");
}

export function amount(item: z.infer<typeof line>) {
  return (milli(item.quantity) * BigInt(item.price) + BigInt(500)) / scale;
}

export function wholeUnit(unit: string, value: string) {
  return unit === "kg" || unit === "litre" || milli(value) % scale === zero;
}

export const command = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("product"),
      ...settings,
      unit: units,
      count: quantity,
    }),
    z.strictObject({
      kind: z.literal("customer"),
      name: label,
      phone: z.string().trim().min(1).max(24).optional(),
      opening: positive.optional(),
      reason: note.optional(),
    }),
    z.strictObject({
      kind: z.literal("adjustment"),
      product: id,
      count: quantity,
      expected: quantity,
      reason: note,
    }),
    z.strictObject({
      kind: z.literal("invite"),
      name: label,
      email: z.email().max(254).toLowerCase(),
    }),
    z.strictObject({ kind: z.literal("cancel_invite"), invite: id }),
    z.strictObject({ kind: z.literal("revoke_employee"), invite: id }),
    z.strictObject({ kind: z.literal("reversal"), original: id, reason: note }),
    z.strictObject({
      kind: z.literal("edit_product"),
      product: id,
      revision: z.int().nonnegative(),
      ...settings,
    }),
    z.strictObject({
      kind: z.literal("opening_debt"),
      customer: id,
      opening: positive,
      reason: note,
    }),
    z.strictObject({ kind: z.literal("expense"), description: note, total: positive }),
    z.strictObject({
      kind: z.literal("repayment"),
      customer: id,
      total: positive,
      expected: balance,
    }),
    z.strictObject({
      kind: z.literal("purchase"),
      ...order,
      supplier: label.optional(),
      reference: label.optional(),
      allowDuplicate: z.boolean().optional(),
    }),
    z.strictObject({
      kind: z.literal("sale"),
      total: positive,
      lines: z.array(saleLine).min(1).max(100),
      settlement: z.enum(["paid", "credit", "partial"]),
      received: balance,
      customer: id.optional(),
      expected: balance.optional(),
    }),
  ])
  .superRefine((value, ctx) => {
    if (ctx.issues.length) return;
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (
      value.kind === "product" &&
      (!wholeUnit(value.unit, value.count) ||
        (value.threshold && !wholeUnit(value.unit, value.threshold)))
    )
      issue("Use whole pieces or packs.");
    if (value.kind === "product" && value.packSize && value.unit !== "pack")
      issue("Only packs and bags have a pack size.");
    if (value.kind === "customer" && !!value.opening !== !!value.reason)
      issue("Include an amount and reason for opening debt.");
    if (value.kind === "adjustment" && value.expected === value.count)
      issue("Enter a count different from current stock.");
    if (value.kind === "repayment" && BigInt(value.total) > BigInt(value.expected))
      issue("Repayment exceeds outstanding udhar.");
    if (value.kind === "purchase" || value.kind === "sale") {
      if (value.lines.some((item) => amount(item) <= zero))
        issue("Each line must total at least one paisa.");
      if (String(value.lines.reduce((sum, item) => sum + amount(item), zero)) !== value.total)
        issue("Review the order total.");
    }
    if (value.kind === "sale") {
      const received = BigInt(value.received);
      if (value.settlement === "paid") {
        if (value.received !== value.total || value.customer || value.expected)
          issue("Full payment must match the total.");
      } else {
        if (!value.customer || value.expected === undefined) issue("Choose a customer for udhar.");
        if (
          value.settlement === "credit"
            ? received !== zero
            : received <= zero || received >= BigInt(value.total)
        )
          issue("Partial payment must be above zero and below the sale total.");
      }
    }
  });

export type Command = z.infer<typeof command>;
export type Kind = Command["kind"];
export const role = z.enum(["owner", "employee"]);
export type Role = z.infer<typeof role>;
export function canPost(access: Role, body: Command) {
  if (access === "owner") return true;
  return (
    access === "employee" &&
    (body.kind === "repayment" ||
      (body.kind === "customer" && !body.opening) ||
      (body.kind === "sale" &&
        body.lines.every((line) => line.price === line.listedPrice && !line.overrideReason)))
  );
}
export const invitation = z.strictObject({ shop: id, id });
export const pendingInvitations = z.array(invitation.extend({ name: label }));

export const submission = z
  .strictObject({
    shop: id,
    key: id,
    body: command,
    confirmed: z.literal(true),
    source: z.enum(["manual", "voice"]),
  })
  .refine(
    ({ source, body }) =>
      source === "manual" || ["sale", "purchase", "expense", "repayment"].includes(body.kind),
  );
export type Submission = z.infer<typeof submission>;

const integer = z.string().regex(/^-?\d+$/);
const numeric = z.string().regex(/^-?\d+(\.\d{1,3})?$/);
const entry = z.object({
  id,
  kind: z.string(),
  at: z.iso.datetime({ offset: true }),
  actor: id,
  actorName: z.string(),
  original: id.nullable(),
  reversedBy: id.nullable(),
  details: z.object({
    previousName: z.string().optional(),
    previousPrice: integer.nullish(),
    previousPurchasePrice: integer.nullish(),
    purchasePrice: integer.nullish(),
    previousThreshold: numeric.nullish(),
    price: integer.nullish(),
    threshold: numeric.nullish(),
    count: numeric.nullish(),
    expected: numeric.nullish(),
    email: z.string().optional(),
    originalKind: z.string().optional(),
    member: id.nullish(),
    invite: id.optional(),
  }),
  source: z.string(),
  reason: z.string().nullable(),
  name: z.string().nullable(),
  phone: z.string().nullable(),
  total: integer.nullable(),
  received: integer.nullable(),
  debt: integer.nullable(),
  quantity: numeric.nullable(),
  unit: units.nullable(),
  reference: z.string().nullable(),
  lines: z.array(
    z.object({
      name: z.string(),
      unit: units,
      quantity: numeric,
      price: integer,
      amount: integer,
      listedPrice: integer.nullish(),
      overrideReason: z.string().nullish(),
    }),
  ),
});
export const entries = z.array(entry);
export const snapshot = z.object({
  shop: id,
  today: z.iso.date(),
  entries,
  team: z
    .array(
      z.object({
        id,
        member: id.nullable(),
        email: z.string(),
        name: z.string(),
        state: z.enum(["active", "pending", "expired", "revoked"]),
      }),
    )
    .optional(),
  totals: z
    .object({
      sales: integer,
      received: integer,
      credit: integer,
      purchases: integer,
      repayments: integer,
      expenses: integer,
    })
    .nullable(),
  products: z.array(
    z.object({
      id,
      name: z.string(),
      unit: units,
      stock: numeric,
      revision: z.int().nonnegative().optional(),
      price: integer.nullable(),
      packSize: packSize.nullish(),
      purchasePrice: integer.nullish(),
      sizeLocked: z.boolean().optional(),
      frequent: z.int().min(1).max(6).nullish(),
      threshold: numeric.nullable(),
    }),
  ),
  customers: z.array(
    z.object({
      id,
      name: z.string(),
      phone: z.string().nullable(),
      balance: integer.nullable(),
      hasOpening: z.boolean().optional(),
    }),
  ),
});
export type Snapshot = z.infer<typeof snapshot>;
export type Entry = z.infer<typeof entry>;
export type Product = Snapshot["products"][number];
export type Customer = Snapshot["customers"][number];
export const sizeLocked = (p: Product) => !!p.sizeLocked || milli(p.stock) > zero;
export const isLow = (p: Product) => p.threshold !== null && milli(p.stock) <= milli(p.threshold);

export const activityQuery = z.strictObject({
  shop: id,
  offset: z.int().nonnegative(),
  day: z.iso.date().optional(),
  actor: id.optional(),
  source: z.enum(["manual", "voice"]).optional(),
  search: z.string().trim().max(120).optional(),
  kind: z.string().max(30).optional(),
  customer: id.optional(),
  product: id.optional(),
});
export type ActivityQuery = z.infer<typeof activityQuery>;

export function stockLabel(value: string, unit: string) {
  const plural =
    (unit === "pack" || unit === "piece") && milli(value) !== scale && milli(value) !== -scale;
  return decimal(milli(value)) + " " + unit + (plural ? "s" : "");
}
