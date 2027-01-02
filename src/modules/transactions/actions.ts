"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { currentShop } from "@/lib/server/supabase";
import { commit, salePrices } from "@/lib/server/posting";
import { activityQuery, entries, submission, canPost } from "./domain";

const problems: Record<string, string> = {
  "Price changed": "Selling price changed. Select the product again and review the price.",
  "Price missing": "Ask the owner to set a selling price first.",
  "Negative udhar": "Reversing this entry would make udhar negative. Check later repayments first.",
  "Cannot reverse entry": "This entry cannot be reversed. Check Activity for an existing reversal.",
  "Product changed": "Product details changed. Reopen the product to review the latest details.",
  "Pack already used": "Add a separate product for a different size after the first stock movement.",
  "Product unchanged": "Change the name, size, price or alert threshold first.",
  "Existing opening debt": "An opening udhar already exists. The owner must reverse it first.",
  "Employee unavailable": "Access has already changed. Check the employee list.",
  "Insufficient stock": "Insufficient stock. Check Inventory and adjust the count if needed.",
  "Unknown product": "Select a product from this shop.",
  "Unknown customer": "Select a customer from this shop.",
  "Stock changed": "Stock changed. Review the updated count.",
  "Balance changed": "Udhar changed. Review the updated balance.",
  "Excess repayment": "Repayment exceeds outstanding udhar.",
  "Duplicate bill": "This supplier and bill reference already exist.",
  "Submission changed": "This submission was already used. Check Activity.",
  "Invalid items": "Check item prices, quantities and units.",
};
type Result =
  | { status: "saved"; receipt: string }
  | { status: "unknown" }
  | { status: "unavailable"; message: string }
  | { status: "invalid"; message: string; duplicate?: boolean };

export async function post(input: unknown): Promise<Result> {
  const parsed = submission.safeParse(input);
  if (!parsed.success) return { status: "invalid", message: "Check the entry and review again." };
  const session = await currentShop();
  if (session.status !== "ready" || session.shop?.id !== parsed.data.shop) {
    return { status: "invalid", message: "Shop unavailable. Check your sign-in." };
  }
  if (!canPost(session.shop.role, parsed.data.body))
    return { status: "invalid", message: "Only the owner can do this." };
  if (parsed.data.body.kind === "invite" && parsed.data.body.email === session.email.toLowerCase())
    return { status: "invalid", message: "Use the employee’s own email address." };
  let receipt;
  let stage: "quote" | "post" = "quote";
  try {
    const { body } = parsed.data;
    if (body.kind === "sale") {
      const quote = await salePrices(session.actor, parsed.data);
      if (!quote) return { status: "invalid", message: "Posting is not configured for this server." };
      if (
        "prices" in quote &&
        body.lines.some((line) => quote.prices[line.product] !== line.listedPrice)
      ) {
        revalidatePath("/", "layout");
        return { status: "invalid", message: problems["Price changed"] };
      }
    }
    stage = "post";
    receipt = await commit(session.actor, parsed.data);
  } catch (error) {
    const code = error instanceof Error && "code" in error ? String(error.code) : "";
    if (!(error instanceof Error) || !/^(P0001|22...|23...|42501|40...)$/.test(code)) {
      const tls = [
        "SELF_SIGNED_CERT_IN_CHAIN",
        "DEPTH_ZERO_SELF_SIGNED_CERT",
        "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
        "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
        "CERT_HAS_EXPIRED",
        "ERR_TLS_CERT_ALTNAME_INVALID",
      ].includes(code);
      // Never log SQL, the connection string, the submitted body or the raw error.
      console.error("Database request failed", { stage, code: tls ? code : "unconfirmed" });
      if (tls || stage === "quote") {
        return {
          status: "unavailable",
          message: tls
            ? "Couldn’t verify the database certificate. Check the server’s database connection."
            : "Couldn’t check selling prices. Check the connection and try again.",
        };
      }
      // The database may already have committed. Keep the original key.
      return { status: "unknown" };
    }
    revalidatePath("/", "layout");
    return {
      status: "invalid",
      duplicate: error.message === "Duplicate bill",
      message:
        problems[error.message] ??
        (code === "23505" ? "That record already exists." : "Check the entry and review again."),
    };
  }
  if (receipt === null)
    return { status: "invalid", message: "Posting is not configured for this server." };
  revalidatePath("/", "layout");
  return { status: "saved", receipt };
}

export async function history(input: unknown) {
  const query = activityQuery.parse(input);
  const session = await currentShop();
  if (session.status !== "ready" || session.shop?.id !== query.shop) return null;
  if (session.shop.role !== "owner" && query.actor && query.actor !== session.actor) return null;
  const { data, error } = await session.client.rpc("shop_history", {
    actor_filter: query.actor,
    source_filter: query.source,
    search_filter: query.search,
    page_offset: query.offset,
    kind_filter: query.kind,
    day_filter: query.day,
    product_filter: query.product,
    customer_filter: query.customer,
  });
  const result = entries.safeParse(data);
  return error || !result.success ? null : result.data;
}

export async function customerBalance(shop: string, customer: string) {
  if (!z.uuid().safeParse(customer).success) return null;
  const session = await currentShop();
  if (session.status !== "ready" || session.shop?.id !== shop) return null;
  const { data, error } = await session.client.rpc("customer_balance", { selected: customer });
  const result = z
    .object({ shop: z.literal(shop), balance: z.string().regex(/^\d+$/) })
    .safeParse(data);
  return !error && result.success ? result.data.balance : null;
}
