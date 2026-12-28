import { z } from "zod";

export const transcriptLimit = 1500;
export const transcriptInput = z.strictObject({
  transcript: z.string().trim().min(1).max(transcriptLimit),
});

// An extraction contains spoken values only. In particular there are no IDs,
// execution flags, inferred totals, or instructions for the user to run.
const text = z.string().trim().min(1).max(120).nullable();
const money = z
  .string()
  .regex(/^\d{1,17}(\.\d{1,2})?$/)
  .nullable();
const item = z.strictObject({
  product: text,
  quantity: z
    .string()
    .regex(/^\d{1,15}(\.\d{1,3})?$/)
    .nullable(),
  unit: z.enum(["piece", "pack", "kg", "litre"]).nullable(),
  unitPrice: money,
});
const lines = z.array(item).min(1).max(20);

export const proposal = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("sale"),
    lines,
    customer: text,
    settlement: z.enum(["paid", "partial", "credit"]).nullable(),
    received: money,
  }),
  z.strictObject({ kind: z.literal("purchase"), lines, supplier: text, reference: text }),
  z.strictObject({ kind: z.literal("expense"), description: text, amount: money }),
  z.strictObject({ kind: z.literal("repayment"), customer: text, amount: money }),
  z.strictObject({
    kind: z.literal("unrecognized"),
    reason: z.enum(["unclear", "multiple", "unsupported"]),
  }),
]);
export const extraction = z.strictObject({ proposal });
export type Proposal = z.infer<typeof proposal>;
export type Recognized = Exclude<Proposal, { kind: "unrecognized" }>;
