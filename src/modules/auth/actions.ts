"use server";

import { revalidatePath } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { callbackUrl, supabaseConfig } from "@/lib/server/config";
import { ownerSession, supabase } from "@/lib/server/supabase";
import { acceptInvite } from "@/lib/server/posting";
import { invitation } from "@/modules/transactions/domain";
import { emailAddress, modes, newPassword, shopName } from "./validation";

type Result = { error?: string; notice?: string };
const unavailable = { error: "The service is unavailable. Please try again." };

function open(path: string): never {
  revalidatePath("/", "layout");
  redirect(path, RedirectType.replace);
}

export async function submit(mode: string, _previous: Result, form: FormData): Promise<Result> {
  if (!modes.safeParse(mode).success || !supabaseConfig()) return unavailable;
  if (mode === "onboard") {
    const { client } = await ownerSession(true);
    const name = shopName.safeParse(form.get("name"));
    if (!name.success) return { error: "Enter a shop name of 1 to 100 characters." };
    const { error } = await client.rpc("onboard_shop", { shop_name: name.data });
    if (error) return { error: "Couldn’t create your shop. Please retry." };
    open("/");
  }

  const password = form.get("password");
  if (mode === "reset") {
    const { client } = await ownerSession(true);
    const parsed = newPassword.safeParse(password);
    if (!parsed.success) return { error: "Choose a password of 8 to 128 characters." };
    const { error } = await client.auth.updateUser({ password: parsed.data });
    if (error) return { error: "Couldn’t change your password. Try another password or request a new link." };
    open("/");
  }

  const email = emailAddress.safeParse(form.get("email")?.toString().trim());
  if (!email.success) return { error: "Enter a valid email address." };
  const client = await supabase(true);
  if (mode === "login") {
    if (typeof password !== "string" || !password) return { error: "Enter your password." };
    const { error } = await client.auth.signInWithPassword({ email: email.data, password });
    if (error) return error.code === "invalid_credentials"
      ? { error: "Check your email address and password." }
      : { error: "Couldn’t sign in. Check your email for a confirmation link or try again." };
    open("/");
  }

  const url = callbackUrl(mode === "forgot");
  if (!url) return unavailable;
  if (mode === "forgot") {
    const { error } = await client.auth.resetPasswordForEmail(email.data, { redirectTo: url });
    if (error) return unavailable;
    return { notice: "If an account exists, open the reset link in this browser." };
  }

  const parsed = newPassword.safeParse(password);
  if (!parsed.success) return { error: "Choose a password of 8 to 128 characters." };
  const { data, error } = await client.auth.signUp({
    email: email.data, password: parsed.data, options: { emailRedirectTo: url },
  });
  if (error) return { error: "Couldn’t create an account. Check your details or try again later." };
  if (data.session) open("/");
  return { notice: "Open the confirmation link in your email in this browser to continue." };
}

export async function join(_previous:Result,form:FormData):Promise<Result>{
  const selected=invitation.safeParse({shop:form.get("shop"),id:form.get("invite")});
  const session=await ownerSession();
  if(!selected.success || !session.confirmed) return {error:"Confirm your email and check the invitation."};
  try {
    if(!await acceptInvite(session.actor,session.email,selected.data.shop,selected.data.id)) return unavailable;
  }catch(error){
    if(error instanceof Error && "code" in error && error.code==="42501")
      return {error:"This invitation is no longer available. Ask the owner to check your access."};
    return {error:"Couldn’t verify your access. Retry the same invitation."};
  }
  open("/");
}
