import { decimal, milli, paise, wholeUnit, type Snapshot } from "../transactions/domain";
import { newDraft, type Draft } from "../transactions/review";
import type { Recognized } from "./proposal";

function normalize(value: string) {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, " ")
    .trim();
}

// Only a unique exact match can be preselected. Partial names are suggestions,
// even if just one shop record currently matches.
function match<T extends { id: string; name: string }>(spoken: string | null, records: T[]) {
  const text = normalize(spoken ?? "");
  const candidates = text
    ? records.filter((r) => (" " + normalize(r.name) + " ").includes(" " + text + " "))
    : [];
  const exact =
    candidates.length === 1 && normalize(candidates[0].name) === text ? candidates[0] : undefined;
  return { exact, ids: candidates.map((r) => r.id) };
}

function usableMoney(input: string | null) {
  if (input) {
    try {
      if (paise(input) !== "0") return input;
    } catch {
      /* Ask for a new amount. */
    }
  }
  return "";
}

export type VoiceDraft = { draft: Draft; questions: string[] };
export function resolve(p: Recognized, shop: Pick<Snapshot, "products" | "customers">): VoiceDraft {
  const questions: string[] = [];
  const draft = newDraft({ kind: p.kind });
  const fields = draft.fields;
  if (p.kind === "purchase" || p.kind === "sale") {
    draft.lines = p.lines.map((line, i) => {
      const label = "Item " + (i + 1);
      const { exact, ids } = match(line.product, shop.products);
      const conflict = exact && line.unit && exact.unit !== line.unit;
      const product = conflict ? undefined : exact;
      if (conflict)
        questions.push(
          label +
            " was spoken in " +
            line.unit +
            ". Check the product and enter its quantity and price in the listed unit.",
        );
      else if (!product)
        questions.push(
          label +
            " — " +
            (!line.product
              ? "Which product?"
              : ids.length
                ? "Which product matches “" + line.product + "”?"
                : "No match for “" + line.product + "”. Choose or add a product."),
        );
      const quantity =
        line.quantity &&
        /[1-9]/.test(line.quantity) &&
        !conflict &&
        (!product || wholeUnit(product.unit, line.quantity))
          ? decimal(milli(line.quantity))
          : "";
      if (!quantity && !conflict)
        questions.push(label + " — how many " + (product?.unit ?? "units") + "?");
      const price = conflict ? "" : usableMoney(line.unitPrice);
      if (!price && !conflict) questions.push(label + " — what is the price per unit?");
      return { product: product?.id ?? "", quantity, price, candidates: ids, spokenUnit: line.unit };
    });
  }
  if (p.kind === "purchase") {
    fields.supplier = p.supplier ?? "";
    fields.reference = p.reference ?? "";
  }
  if (p.kind === "sale") {
    fields.settlement = p.settlement ?? "";
    if (p.settlement === "partial" || (!p.settlement && p.received))
      fields.received = usableMoney(p.received);
    if (
      p.received &&
      p.settlement !== "partial" &&
      !(p.settlement === "credit" && /^0+(\.0+)?$/.test(p.received))
    ) {
      // Never silently replace a conflicting amount with zero or the computed total.
      fields.settlement = "";
      fields.received = usableMoney(p.received);
      questions.push("I heard ₹" + p.received + " received. Check the payment choice and amount.");
    } else if (!p.settlement) questions.push("Was the sale paid, partly paid or on udhar?");
    else if (p.settlement === "partial" && !fields.received) questions.push("How much did you receive?");
  }
  if (p.kind === "repayment" || (p.kind === "sale" && fields.settlement !== "paid")) {
    const { exact, ids } = match(p.customer, shop.customers);
    fields.customer = exact?.id ?? "";
    draft.customerCandidates = ids;
    if (!exact && (fields.settlement || p.kind === "repayment" || p.customer)) {
      questions.push(
        !p.customer
          ? "Which customer?"
          : ids.length
            ? "Which customer matches “" + p.customer + "”?"
            : "No match for “" + p.customer + "”. Choose the correct customer.",
      );
    }
  }
  if (p.kind === "expense" || p.kind === "repayment") {
    fields.amount = usableMoney(p.amount);
    if (!fields.amount) questions.push("What was the amount in rupees?");
    if (p.kind === "expense") {
      fields.description = p.description ?? "";
      if (!fields.description) questions.push("What was the expense for?");
    }
  }
  return { draft, questions };
}
