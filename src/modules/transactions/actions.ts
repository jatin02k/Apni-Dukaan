"use server";

import { revalidatePath } from "next/cache";
import { currentShop } from "@/lib/server/supabase";
import { commit } from "@/lib/server/posting";
import { activityQuery, entries, submission } from "./domain";

const problems: Record<string, string> = {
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
  | { status: "invalid"; message: string; duplicate?: boolean };

export async function post(input: unknown): Promise<Result> {
  const parsed = submission.safeParse(input);
  if (!parsed.success) return { status: "invalid", message: "Check the entry and review again." };
  const session = await currentShop();
  if (session.status !== "ready" || session.shop?.id !== parsed.data.shop) {
    return { status: "invalid", message: "Shop unavailable. Check your sign-in." };
  }
  let receipt;
  try {
    receipt = await commit(session.actor, parsed.data);
  } catch (error) {
    // A transport failure could have happened after COMMIT. Never issue a new key.
    if (!(error instanceof Error) || !("code" in error)) return { status: "unknown" };
    const code = String(error.code);
    if (!/^(P0001|22...|23...|42501|40...)$/.test(code)) return { status: "unknown" };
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
  const { data, error } = await session.client.rpc("shop_activity", {
    page_offset: query.offset,
    kind_filter: query.kind,
    day_filter: query.day,
    product_filter: query.product,
    customer_filter: query.customer,
  });
  const result = entries.safeParse(data);
  return error || !result.success ? null : result.data;
}
