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
  await page.goto("/inventory");
  await button(page, "Add product").click();
  await page.getByLabel("Product name").fill("Basmati 30 kg");
  await page.getByRole("combobox", { name: "Unit", exact: true }).selectOption("pack");
  await page.getByLabel("Opening stock").fill("4");
  await page.getByLabel("Selling price").fill("75");
  await confirm(page, "product");
  await page.goto("/");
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
    await expect(button(staff, "Expense")).toHaveCount(0);
    await expect(button(staff, "Purchase")).toHaveCount(0);
    await button(staff, "Voice").click();
    await expect(
      staff.getByRole("dialog").getByRole("button", { name: /purchase|expense/i }),
    ).toHaveCount(0);
    await staff.keyboard.press("Escape");
    await staff.goto("/inventory");
    await staff.getByText("Basmati 30 kg", { exact: true }).click();
    for (const name of ["Add product", "Edit product", "Adjust stock", "Restock"])
      await expect(button(staff, name)).toHaveCount(0);
    await staff.goto("/udhar");
    await button(staff, "Add customer").click();
    await expect(staff.getByLabel("Opening udhar")).toHaveCount(0);
    await staff.getByLabel("Customer name").fill("Ravi");
    await staff.getByRole("dialog").getByLabel("Phone").fill("1234567890");
    await confirm(staff, "customer");
    await expect(staff.getByText("•••• 7890")).toBeVisible();
    await staff.goto("/");
    await button(staff, "New sale").click();
    const dialog = staff.getByRole("dialog");
    await expect(dialog.getByText("+ Add product")).toHaveCount(0);
    await dialog.getByRole("button", { name: /^Basmati/ }).click();
    await expect(dialog.getByText("₹75 / pack")).toBeVisible();
    await expect(dialog.getByRole("button", { name: /Change price/ })).toHaveCount(0);
    await expect(dialog.getByLabel("Sell price")).toHaveCount(0);
    await expect(dialog.getByLabel("Quantity")).toHaveValue("1");
    await button(staff, "Udhar").click();
    await dialog.getByRole("combobox", { name: "Customer", exact: true }).selectOption({ index: 1 });
    await expect(dialog).toContainText("Outstanding ₹0");
    await button(staff, "Confirm sale").click();
    await expect(dialog).toHaveCount(0);
    await staff.goto("/activity");
    await staff.getByRole("button", { name: /Sale · Ravi/ }).click();
    await expect(staff.getByRole("dialog")).toContainText("Meena");
    await expect(button(staff, "Reverse transaction")).toHaveCount(0);

    await page.goto("/");
    await expect(page.getByLabel("Daily overview")).toContainText("₹75");
    await page.getByText("Manage employees").click();
    await button(page, "Revoke access").click();
    await confirm(page, "revocation");
    await staff.goto("/");
    await expect(staff.getByLabel("Shop name")).toBeVisible();
    await expect(staff.getByText("Ravi")).toHaveCount(0);
    await page.goto("/activity");
    await page.getByRole("combobox", { name: "Employee" }).selectOption({ index: 2 });
    await page.getByLabel("Entry source").selectOption("manual");
    await page.getByRole("combobox", { name: "Type" }).selectOption("sale");
    await page.getByLabel("Search activity").fill("Basmati");
    await button(page, "Search").click();
    await page.getByRole("button", { name: /Sale · Ravi/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Meena");
    await button(page, "Reverse transaction").click();
    await page.getByLabel("Reason for reversal").fill("Duplicate sale");
    await confirm(page, "reversal");
    await page.goto("/activity");
    await page.getByRole("button", { name: /Reversal · Ravi/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Duplicate sale");
    await expect(page.getByRole("dialog")).toContainText("−₹75");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: /Sale · Ravi/ }).click();
    await expect(page.getByRole("dialog")).toContainText("Reversed by receipt");
    await expect(button(page, "Reverse transaction")).toHaveCount(0);
    await page.goto("/");
    await expect(page.getByLabel("Daily overview")).toContainText("Expenses₹0");
    await button(page, "New sale").click();
    const ownerDialog = page.getByRole("dialog");
    await ownerDialog.getByRole("button", { name: /^Basmati/ }).click();
    await ownerDialog.getByRole("button", { name: /Change price/ }).click();
    await ownerDialog.getByLabel("Sell price").fill("70");
    await button(page, "Paid in full").click();
    await button(page, "Confirm sale").click();
    await expect(ownerDialog.getByRole("alert")).toContainText("reason");
    await ownerDialog.getByLabel("Reason for one-off price").fill("Wholesale rate");
    await button(page, "Confirm sale").click();
    await expect(ownerDialog).toHaveCount(0);
    await page.goto("/activity");
    await page
      .getByRole("button", { name: /Sale.*₹70/ })
      .first()
      .click();
    await expect(ownerDialog).toContainText("Wholesale rate");
    await expect(ownerDialog).toContainText("₹75");
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  } finally {
    await staff.close();
  }
});
