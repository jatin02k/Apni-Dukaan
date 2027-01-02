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
  await dialog.getByRole("button", { name: /^Tea/ }).click();
  await button("Partly paid").click();
  await field("Amount received").fill("3");
  await dialog.getByRole("combobox", { name: "Customer" }).selectOption({ index: 1 });
  await button("Remove Tea").click();
  await dialog.getByRole("button", { name: /^Tea/ }).click();
  await expect(button("Confirm sale")).toBeDisabled();
  await button("Partly paid").click();
  await expect(field("Amount received")).toHaveValue("");
  await expect(dialog.getByRole("combobox", { name: "Customer" })).toHaveValue("");
  await field("Quantity").fill("8");
  await expect(dialog.getByRole("button", { name: /Change price/ })).toContainText("₹15 / pack");
  await field("Amount received").fill("25");
  await dialog.getByRole("combobox", { name: "Customer" }).selectOption({ index: 1 });
  await button("Confirm sale").click();
  await expect(dialog.getByRole("alert")).toContainText("Insufficient stock");
  await field("Quantity").fill("5");
  await expect(dialog).toContainText("New udhar ₹50");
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

test("manual catalogue edits keep original product history", async ({ page }, info) => {
  test.skip(!process.env.KIRANA_TEST_SOCKET, "Requires disposable PostgreSQL");
  await page.goto("/auth?mode=signup");
  await page.getByLabel("Email address").fill("products-" + info.project.name + "@example.invalid");
  await page.getByLabel(/Password/).fill("fixture-only");
  const click = (name: string) => page.getByRole("button", { name, exact: true }).click();
  await click("Create account");
  await page.getByLabel("Shop name").fill("New shop");
  await click("Create shop");
  await page.getByRole("link", { name: "Inventory" }).click();
  await click("Add product");
  await page.getByLabel("Product name").fill("Tea");
  await page.getByRole("combobox", { name: "Unit" }).selectOption("pack");
  await page.getByLabel("Opening stock").fill("5");
  await click("Review product");
  await click("Confirm product");
  await page.locator("summary").getByText("Tea", { exact: true }).click();
  await click("Edit product");
  await page.getByLabel("Product name").fill("Tea leaf");
  await page.getByLabel("Selling price").fill("40.05");
  await click("Review product changes");
  await click("Confirm product changes");
  await expect(page.locator("summary:visible")).toContainText("₹40.05");
  await page.getByRole("link", { name: "Activity" }).click();
  await expect(page.getByText("Opening stock · Tea", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: /Product changed · Tea leaf/ }).click();
  await expect(page.getByRole("dialog")).toContainText("Previous nameTea");
});

test("whole bags, restocking and a fast sale alongside loose goods", async ({ page }, info) => {
  test.skip(!process.env.KIRANA_TEST_SOCKET, "Requires disposable PostgreSQL");
  test.setTimeout(60000);
  const dialog = page.getByRole("dialog");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const click = (name: string) => button(name).click();
  const save = async (name: string) => {
    await click("Review " + name);
    await click("Confirm " + name);
    await expect(dialog).toHaveCount(0);
  };
  await page.goto("/auth?mode=signup");
  await page.getByLabel("Email address").fill("counter-" + info.project.name + "@example.invalid");
  await page.getByLabel("Password").fill("fixture-only");
  await click("Create account");
  await page.getByLabel("Shop name").fill("Rice Depot");
  await click("Create shop");
  await page.getByRole("link", { name: "Inventory" }).click();
  for (const bag of [true, false]) {
    await click("Add product");
    await dialog.getByLabel("Product name").fill("Rice");
    await dialog.getByLabel("Unit").selectOption(bag ? "pack" : "kg");
    if (bag) {
      await dialog.getByLabel("Pack size").fill("30");
      await dialog.getByLabel("Purchase price").fill("1150");
      await dialog.getByLabel("Low stock at").fill("2");
    }
    await dialog.getByLabel("Opening stock").fill(bag ? "2" : "5.25");
    await dialog.getByLabel("Selling price").fill(bag ? "1500" : "55.50");
    await save("product");
  }
  const bagRow = page.locator("details").filter({ hasText: "Rice · 30 kg" }).first();
  if (!(await bagRow.evaluate((e) => e.hasAttribute("open")))) await bagRow.locator("summary").click();
  await bagRow.getByRole("button", { name: "Restock" }).click();
  await expect(dialog.getByLabel("Buy price")).toHaveValue("1150.00");
  await dialog.getByLabel("Quantity").fill("3");
  await save("purchase");
  await expect(bagRow.locator("summary")).toContainText("5 packs");
  await page.getByRole("link", { name: "Home", exact: true }).click();
  const catalogue = dialog.getByRole("region", { name: "Choose products" });
  const bag = catalogue.getByRole("button", { name: /30 kg/ });
  const basket = dialog.getByRole("region", { name: "Basket" });
  await click("New sale");
  await dialog.getByLabel("Search products").fill("30 rice");
  await expect(catalogue.locator(".counter-product")).toHaveCount(1);
  await bag.click();
  await dialog.getByRole("button", { name: /Increase Rice/ }).click();
  await expect(dialog.getByLabel("Quantity")).toHaveValue("2");
  await dialog.getByRole("button", { name: /Decrease Rice/ }).click();
  await catalogue.getByRole("button", { name: /5.25 kg/ }).click();
  await dialog.getByLabel("Quantity Rice in kg").fill("0.5");
  await expect(dialog.locator("footer")).toContainText("₹1,527.75");
  await expect(basket).toContainText("4.75 kg after sale");
  await click("Paid in full");
  await expect(dialog.getByLabel("Customer")).toHaveCount(0);
  await expect(dialog.getByText("Review sale")).toHaveCount(0);
  await expect(button("Confirm sale")).toBeInViewport();
  const left = await catalogue.boundingBox(),
    right = await basket.boundingBox();
  expect(
    info.project.name === "mobile"
      ? right!.y >= left!.y + left!.height - 1
      : right!.x > left!.x + left!.width - 1,
  ).toBe(true);
  expect(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
  await page.screenshot({ path: info.outputPath("basket.png") });
  await button("Confirm sale").evaluate((b) => {
    (b as HTMLButtonElement).click();
    (b as HTMLButtonElement).click();
  });
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("Daily overview")).toContainText("₹1,527.75");

  const start = Date.now();
  await click("New sale");
  await expect(catalogue.getByText("Frequently sold")).toBeVisible();
  await bag.click();
  await click("Paid in full");
  await click("Confirm sale");
  await expect(dialog).toHaveCount(0);
  const elapsed = Date.now() - start;
  console.log(info.project.name + " automated four-tap counter sale " + elapsed + " ms");
  expect(elapsed).toBeLessThan(10000);
  await expect(page.getByLabel("Daily overview")).toContainText("₹3,027.75");
  await page.getByRole("link", { name: "Inventory" }).click();
  await expect(bagRow.locator("summary")).toContainText("3 packs");
  await expect(page.getByText("4.75 kg", { exact: true })).toBeVisible();
  if (!(await bagRow.evaluate((e) => e.hasAttribute("open")))) await bagRow.locator("summary").click();
  await bagRow.getByRole("button", { name: /movements/i }).click();
  await expect(bagRow.getByRole("button", { name: /Purchase/ })).toContainText("+3 packs");
  await expect(bagRow.getByRole("button", { name: /Sale/ })).toHaveCount(2);
});
