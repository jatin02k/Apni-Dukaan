import { describe, expect, it } from "vitest";
import { emailAddress, newPassword, shopName } from "./validation";

describe("owner inputs", () => {
  it("trims shop names and allows local scripts", () => {
    expect(shopName.parse("  शर्मा किराना  ")).toBe("शर्मा किराना");
    expect(shopName.safeParse("   ").success).toBe(false);
    expect(shopName.safeParse("a".repeat(101)).success).toBe(false);
  });
  it("rejects malformed emails and short new passwords", () => {
    expect(emailAddress.safeParse("owner").success).toBe(false);
    expect(newPassword.safeParse("short").success).toBe(false);
  });
});
