import { expect, test } from "@playwright/test";

test("protected routes require sign-in and ignore preview switches", async ({ page }) => {
  for (const path of ["/", "/inventory", "/activity", "/udhar", "/onboarding", "/auth?mode=reset"]) {
    await page.goto(path + (path.startsWith("/auth") ? "" : "?state=empty"));
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
    await expect(page.getByText("Sharma Kirana")).toHaveCount(0);
  }
});

test("owner setup, session isolation, sign-out and password recovery", async ({ page }, info) => {
  const email = info.project.name + "@example.invalid";
  const name = "Kavita Stores";
  await page.goto("/auth?mode=signup");
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByLabel(/Password/).fill("fixture-only");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Shop name")).toBeVisible();
  await page.getByLabel("Shop name").fill("   ");
  await page.getByRole("button", { name: "Create shop" }).click();
  await expect(page.getByText(/Enter a shop name/)).toBeVisible();
  await page.getByLabel("Shop name").fill(name);
  await page.getByRole("button", { name: "Create shop" }).click();
  await expect(page.getByRole("banner")).toContainText(name);
  await expect(page.getByText("No entries yet")).toBeVisible();
  await page.goto("/onboarding");
  await expect(page).toHaveURL("/");
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(page.getByText("No products yet")).toBeVisible();
  await page.getByRole("button", { name: "Shop profile" }).click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page).toHaveURL("/auth");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  await expect(page.getByText(name)).toHaveCount(0);

  await page.getByRole("link", { name: "Forgot password?" }).click();
  await expect(page.getByRole("heading", { name: "Reset your password" })).toBeVisible();
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByRole("button", { name: "Send reset link" }).click();
  await expect(page.getByText(/open the reset link/)).toBeVisible();
  await page.goto("/auth/confirm?flow=recovery&code=" + encodeURIComponent(email));
  await page.getByLabel("New password").fill("fixture-changed");
  await page.getByRole("button", { name: "Update password" }).click();
  await expect(page.getByRole("banner")).toContainText(name);
  await page.context().clearCookies();
  await page.goto("/auth");
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByLabel("Password").fill("fixture-changed");
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page.getByRole("banner")).toContainText(name);
});

test("email confirmation establishes a session and expired codes fail closed", async ({ page }, info) => {
  const email = "confirm-" + info.project.name + "@example.invalid";
  await page.goto("/auth/confirm?code=expired&next=https://example.invalid");
  await expect(page.getByText(/link is invalid or expired/)).toBeVisible();
  await page.goto("/auth?mode=signup");
  await page.getByRole("textbox", { name: "Email address" }).fill(email);
  await page.getByLabel(/Password/).fill("fixture-only");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByText(/Open the confirmation link/)).toBeVisible();
  await page.goto("/auth/confirm?code=" + encodeURIComponent(email));
  await expect(page.getByLabel("Shop name")).toBeVisible();
  const cookies = await page.context().cookies();
  expect(cookies.some((c) => c.name.includes("auth-token") && c.httpOnly)).toBe(true);
});
