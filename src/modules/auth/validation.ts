import { z } from "zod";

export const shopName = z.string().trim().min(1).max(100);
export const emailAddress = z.email().max(254);
export const newPassword = z.string().min(8).max(128);
export const modes = z.enum(["login", "signup", "forgot", "reset", "onboard"]);
export type Mode = z.infer<typeof modes>;
