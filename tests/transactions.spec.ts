import { expect, test } from "@playwright/test";

test("manual posting reconciles stock, sales, credit and expenses", async ({ page }, info) => {
  test.skip(!process.env.KIRANA_TEST_SOCKET, "Use npm run test:workflows for real PostgreSQL.");
  test.setTimeout(60000);
  page.setDefaultTimeout(7000);
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const field = (name: string) => page.getByLabel(name, { exact: false });
  const dialog = page.getByRole("dialog");
  const confirm = async (name: string) => {
    await button("Review " + name).click();
    await button("Confirm " + name).click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: /saved/ })).toBeVisible();
  };
  const go = (name: string) => page.getByRole("navigation").getByRole("link", { name }).click();
  await page.goto("/auth?mode=signup");
  await field("Email address").fill("sale-" + info.project.name + "@example.invalid");
  await field("Password").fill("fixture-only");
  await button("Create account").click();
  await field("Shop name").fill("Local test shop");
  await button("Create shop").click();
  await go("Inventory");
  await button("Add product").click();
  await field("Product name").fill("Tea");
  await field("Unit").selectOption("pack");
  await field("Opening stock").fill("5");
  await field("Selling price").fill("15");
  await field("Low stock at").fill("2");
  await confirm("product");
  await expect(page.getByText("5 packs", { exact: true })).toBeVisible();
  await go("Udhar");
  await button("Add customer").click();
  await field("Customer name").fill("Kavita");
  await confirm("customer");
  await go("Home");
  await button("Purchase").click();
  await dialog.getByRole("combobox", { name: "Product" }).selectOption({ index: 1 });
  await field("Quantity").fill("2");
  await field("Buy price").fill("10");
  await confirm("purchase");
  await button("New sale").click();
  await dialog.getByRole("combobox", { name: "Product" }).selectOption({ index: 1 });
  await field("Quantity").fill("8");
  await button("Use selling price ₹15").click();
  await field("Payment").selectOption("partial");
  await field("Amount received").fill("25");
  await dialog.getByRole("combobox", { name: "Customer" }).selectOption({ index: 1 });
  await button("Review sale").click();
  await expect(dialog.getByRole("alert")).toContainText("Insufficient stock");
  await field("Quantity").fill("5");
  await button("Review sale").click();
  await expect(dialog).toContainText("₹50");
  await page.screenshot({ path: info.outputPath("review.png") });
  // Discard the committed action's HTTP response. Retrying must return the
  // original receipt even though only two packs remain after the sale.
  if (info.project.name === "mobile") {
    await page.route("**/*", async (route) => {
      if (!route.request().headers()["next-action"]) return route.continue();
      const result = await route.fetch();
      expect(result.ok()).toBeTruthy();
      await route.abort("failed");
    });
  }
  await button("Confirm sale").click();
  if (info.project.name === "mobile") {
    await expect(dialog.getByRole("alert")).toContainText("Status unknown");
    await page.unroute("**/*");
    await button("Retry same entry").click();
  }
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Daily overview")).toContainText("₹75");
  await expect(page.getByText("2 packs left")).toBeVisible();
  await button("Repayment").click();
  await dialog.getByRole("combobox", { name: "Customer" }).selectOption({ index: 1 });
  await field("Amount ₹").fill("20");
  await confirm("repayment");
  await expect(page.getByRole("link", { name: /Outstanding udhar/ })).toContainText("₹30");
  await button("Expense").click();
  await field("Description").fill("Delivery");
  await field("Amount ₹").fill("7");
  await button("Review expense").click();
  await button("Edit").click();
  await button("Cancel").click();
  await expect(page.getByText("Delivery", { exact: false })).toHaveCount(0);
  await button("Expense").click();
  await field("Description").fill("Delivery");
  await field("Amount ₹").fill("7");
  await confirm("expense");
  await expect(page.getByLabel("Daily overview")).toContainText("Expenses₹7");
  await page.screenshot({ path: info.outputPath("shop.png") });
  await go("Inventory");
  await page.locator("summary:visible").getByText("Tea", { exact: true }).click();
  await button("Adjust stock").click();
  await field("Actual count").fill("1");
  await field("Reason").fill("Damaged pack");
  await confirm("stock adjustment");
  await expect(page.getByText("Low · 1 pack")).toBeVisible();
  await go("Udhar");
  await page.locator("summary:visible").getByText("Kavita", { exact: true }).click();
  await button("Show credit ledger").click();
  await expect(page.getByRole("button", { name: /Sale · Kavita/ })).toBeVisible();
  await go("Activity");
  await page.getByRole("combobox", { name: "Type" }).selectOption("sale");
  await page.getByRole("button", { name: /Sale · Kavita/ }).click();
  await expect(dialog).toContainText("₹25");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
