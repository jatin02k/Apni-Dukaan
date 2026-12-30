"use client";

import { useActionState } from "react";
import Link from "next/link";
import { Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { submit,join } from "./actions";
import type { Mode } from "./validation";

const copy = {
  login: ["Welcome back", "Sign in to manage your shop.", "Sign in"],
  signup: ["Create your account", "Use your own email address to manage your shop.", "Create account"],
  forgot: ["Reset your password", "Enter your account email to get a recovery link.", "Send reset link"],
  reset: ["Choose a new password", "Use at least 8 characters.", "Update password"],
  onboard: ["Name your shop", "For new owners only. Employees should sign in with their invited email and choose Join shop.", "Create shop"],
};

function JoinForm({invite}:{invite:Invite}){
  const [state,action,pending]=useActionState(join,{});
  return <form action={action} className="entry-fields mb-4 rounded-xl bg-secondary p-4">
    <input name="shop" type="hidden" value={invite.shop}/>
    <input name="invite" type="hidden" value={invite.id}/>
    <p className="text-sm">You’ve been invited to join <strong className="wrap-anywhere">{invite.name}</strong> as an employee. You can belong to one shop at a time.</p>
    <button className="save-entry" disabled={pending}>{pending?"Joining…":"Join shop"}</button>
    {state.error && <p role="alert">{state.error}</p>}
  </form>
}

type Invite={shop:string;id:string;name:string};
export function OwnerForm({ mode, expired = false, invites }: { mode: Mode; expired?: boolean; invites?:Invite[] | null }) {
  const [result, action, pending] = useActionState(submit.bind(null, mode), {});
  const [heading, subtitle, button] = copy[mode];
  const input = "mt-1.5 block min-h-12 w-full rounded-xl border bg-white px-3 text-base font-normal";
  return (
    <main id="main" className="mx-auto w-full max-w-md px-5 pt-[9vh]">
      <div className="mb-6 flex items-center gap-3 text-xl font-bold text-primary">
        <span className="grid size-11 place-items-center rounded-2xl bg-primary text-white"><Store /></span>
        Kirana Agent
      </div>
      <div className="rounded-2xl border bg-card p-5 sm:p-7">
        {invites?.map(i=><JoinForm key={i.id} invite={i}/>)}
        {invites===null && <p className="hint mb-3">Couldn’t check employee invitations. Verify your email and <a className="underline" href="/onboarding">try again</a> before creating a separate shop.</p>}
        <h1 className="text-2xl font-bold tracking-tight">{heading}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{subtitle}</p>
        {expired && <p role="alert" className="mt-4 text-sm text-destructive">This link is invalid or expired. Request a new one.</p>}
        <form action={action} className="mt-6 grid gap-4 text-sm font-semibold">
          {mode === "onboard" ? (
            <label>Shop name<input className={input} name="name" autoComplete="organization" required maxLength={100} /></label>
          ) : <>
            {mode !== "reset" && <label>Email address<input className={input} type="email" name="email"
              autoComplete="email" required maxLength={254} /></label>}
            {mode !== "forgot" && <label>{mode === "reset" ? "New password" : "Password"}
              <input className={input} type="password" name="password" required
                minLength={mode === "login" ? 1 : 8} autoComplete={mode === "login" ? "current-password" : "new-password"} />
              {mode === "signup" && <span className="text-xs font-normal text-muted-foreground">At least 8 characters</span>}
            </label>}
          </>}
          {result.error && <p role="alert" className="text-destructive">{result.error}</p>}
          {result.notice && <p role="status" className="hint">{result.notice}</p>}
          <Button type="submit" disabled={pending} className="min-h-12 text-base">{pending ? "Please wait…" : button}</Button>
        </form>
        <div className="mt-3 flex flex-wrap justify-between text-sm font-semibold text-primary [&_a]:flex [&_a]:min-h-11 [&_a]:items-center">
          {mode === "login" ? <>
            <Link href="/auth?mode=forgot">Forgot password?</Link>
            <Link href="/auth?mode=signup">Create account</Link>
          </> : mode === "onboard" || mode === "reset" ? <SignOut /> : <Link href="/auth">Back to sign in</Link>}
        </div>
      </div>
    </main>
  );
}

export function SignOut() {
  return <form action="/auth/signout" method="post"><Button type="submit" variant="outline" className="min-h-11">Sign out</Button></form>;
}
