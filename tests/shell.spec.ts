import { test, expect } from "@playwright/test";

test("screens fit, remain navigable and expose the current page", async ({ page }, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/preview");
  for (const name of ["Home", "Inventory", "Udhar", "Activity"]) {
    const link = page.getByRole("navigation").getByRole("link", { name });
    if (name !== "Home") await link.click();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(page.getByRole("heading", { name: name === "Home" ? "Today’s sales" : name, level: 1 })).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    const targets = await page.locator("a:not(.skip-link), button, select").evaluateAll((nodes) =>
      nodes.filter((el) => {
        const { width, height } = el.getBoundingClientRect();
        return (width || height) && (width < 44 || height < 44);
      }).map((el) => el.textContent));
    expect(targets).toEqual([]);
    await page.screenshot({ path: testInfo.outputPath(name + ".png") });
    const last = page.locator("main :is(a, button):visible").last();
    await page.getByRole("navigation").getByRole("link").first().focus();
    await page.keyboard.press("Shift+Tab");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    await expect.poll(() => last.evaluate((el) => el.getBoundingClientRect().bottom <=
      document.querySelector("nav")!.getBoundingClientRect().top)).toBe(true);
  }
  expect(errors).toEqual([]);
});

test("dashboard links, product search and stock filtering", async ({ page }) => {
  await page.goto("/preview");
  await expect(page.getByText("₹12,480")).toBeVisible();
  await page.getByRole("link", { name: "View all low stock" }).click();
  await expect(page.getByRole("button", { name: "Low stock" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("4 products")).toBeVisible();
  await page.getByRole("searchbox").fill("salt");
  await page.getByRole("button", { name: /Tata Salt/ }).click();
  await expect(page.getByRole("dialog")).toContainText("2 packs");
  await page.getByRole("button", { name: "Close" }).click();
  await page.getByRole("searchbox").fill("no match");
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByText("12 products")).toBeVisible();
});

test("udhar balances and activity drill-down", async ({ page }) => {
  await page.goto("/preview");
  await page.getByRole("link", { name: /Outstanding udhar/ }).click();
  const udhar = page.getByRole("main").filter({ has: page.getByRole("heading", { name: "Udhar" }) });
  await expect(udhar.getByText("₹8,770")).toBeVisible();
  await page.getByRole("searchbox").fill("sunita");
  await page.getByRole("button", { name: /Sunita Devi/ }).click();
  await expect(page.getByRole("dialog")).toContainText("₹1,860");
  await page.keyboard.press("Escape");
  await page.getByRole("navigation").getByText("Activity").click();
  await page.getByLabel("Date").selectOption("Yesterday");
  await page.getByRole("button", { name: "Repayment", exact: true }).click();
  await expect(page.getByText("No matches")).toBeVisible();
  await page.getByLabel("Date").selectOption("Today");
  await page.getByRole("button", { name: /Amit Verma/ }).click();
  await expect(page.getByRole("dialog")).toContainText("₹500");
});

test("voice and shortcuts are dismissible previews with focus return", async ({ page }) => {
  await page.goto("/preview");
  for (const name of ["Voice", "New sale", "Purchase", "Expense", "Repayment"]) {
    const trigger = page.getByRole("button", { name, exact: true });
    await trigger.focus();
    await page.keyboard.press("Enter");
    await expect(page.getByRole("dialog")).toContainText(/preview/i);
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
});

test("loading, empty and retry states on each route", async ({ page }) => {
  for (const path of ["", "/inventory", "/udhar", "/activity"]) {
    await page.goto("/preview" + path + "?state=loading");
    await expect(page.getByRole("main").getByText("Loading shop data")).toBeAttached();
    await page.goto("/preview" + path + "?state=empty");
    await page.getByRole("button", { name: "View sample data" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.goto("/preview" + path + "?state=error");
    await expect(page.getByRole("main").getByRole("alert")).toContainText("Couldn’t load");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  }
});
