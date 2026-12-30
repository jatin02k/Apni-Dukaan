import { test, expect, type Page } from "@playwright/test";

async function signup(page: Page, email: string) {
  await page.goto("/auth?mode=signup");
  await page.getByLabel("Email address").fill(email);
  await page.getByLabel(/Password/).fill("fixture-only");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Shop name")).toBeVisible();
}
function button(page: Page, name: string) {
  return page.getByRole("button", { name, exact: true });
}
async function confirm(page: Page, operation: string) {
  await button(page, "Review " + operation).click();
  await button(page, "Confirm " + operation).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

test("employee accepts the invitation, posts manually and loses access while audit history survives", async ({
  page,
  browser,
}, info) => {
  test.skip(!process.env.KIRANA_TEST_SOCKET, "Requires disposable PostgreSQL");
  test.setTimeout(90000);
  page.setDefaultTimeout(8000);
  const email = "employee-" + info.project.name + "@example.invalid";
  await signup(page, "manager-" + info.project.name + "@example.invalid");
  await page.getByLabel("Shop name").fill("Sunrise Store");
  await button(page, "Create shop").click();
  await page.getByText("Manage employees").click();
  await button(page, "Invite employee").click();
  await page.getByLabel("Employee name").fill("Meena");
  await page.getByLabel("Employee email").fill(email);
  await confirm(page, "invitation");
  await expect(page.getByText("Meena · pending")).toBeVisible();

  const staff = await browser.newPage({
    baseURL: info.project.use.baseURL,
    viewport: page.viewportSize(),
  });
  try {
    await signup(staff, email);
    await button(staff, "Join shop").click();
    await expect(staff.getByRole("banner")).toContainText("Sunrise Store");
    await expect(staff.getByText("Manage employees")).toHaveCount(0);
    await expect(staff.getByLabel("Daily overview")).toHaveCount(0);
    await button(staff, "Expense").click();
    await staff.getByLabel("Description").fill("Delivery van");
    await staff.getByLabel("Amount ₹").fill("75");
    await confirm(staff, "expense");
    await staff.goto("/activity");
    await staff.getByRole("button", { name: /Expense · Delivery van/ }).click();
    await expect(staff.getByRole("dialog")).toContainText("Meena");
    await expect(button(staff, "Reverse transaction")).toHaveCount(0);

    await page.goto("/");
    await expect(page.getByLabel("Daily overview")).toContainText("Expenses₹75");
    await page.getByText("Manage employees").click();
    await button(page, "Revoke access").click();
    await confirm(page, "revocation");
    await staff.goto("/");
    await expect(staff.getByLabel("Shop name")).toBeVisible();
    await expect(staff.getByText("Delivery van")).toHaveCount(0);
    await page.goto("/activity");
    await page.getByRole("combobox", { name: "Employee" }).selectOption({ index: 2 });
    await page.getByLabel("Entry source").selectOption("manual");
    await page.getByRole("combobox", { name: "Type" }).selectOption("expense");
    await page.getByLabel("Search activity").fill("delivery");
    await button(page, "Search").click();
    await page.getByRole("button", { name: /Expense · Delivery van/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Meena");
    await button(page, "Reverse transaction").click();
    await page.getByLabel("Reason for reversal").fill("Duplicate delivery charge");
    await confirm(page, "reversal");
    await page.goto("/activity");
    await page.getByRole("button", { name: /Reversal · Delivery van/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Duplicate delivery charge");
    await expect(page.getByRole("dialog")).toContainText("−₹75");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Expense · Delivery van/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Reversed by receipt");
    await expect(button(page, "Reverse transaction")).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByLabel("Daily overview")).toContainText("Expenses₹0");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await staff.close();
  }
});
