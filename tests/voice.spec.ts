import { test, expect, type Page } from "@playwright/test";

// Chromium supplies a synthetic audio signal. Exercise the actual recorder,
// WAV conversion and network boundary without accessing a physical microphone.
test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ page }, info) => {
  page.setDefaultTimeout(8000);
  await page.goto("/auth?mode=signup");
  await page
    .getByLabel("Email address")
    .fill("voice-" + info.project.name + "-" + info.testId + "@example.invalid");
  await page.getByLabel("Password").fill("fixture-only");
  await button(page, "Create account").click();
  await page.getByLabel("Shop name").fill("Voice test shop");
  await button(page, "Create shop").click();
  await expect(button(page, "Voice")).toBeVisible();
});

test("microphone denial leaves manual entry available", async ({ page }) => {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      throw new DOMException("Denied", "NotAllowedError");
    };
  });
  await button(page, "Voice").click();
  await button(page, "Start recording").click();
  await expect(page.getByRole("alert")).toContainText("Microphone access denied");
  await page
    .getByRole("dialog")
    .getByRole("button", { name: /expense/i })
    .click();
  await expect(page.getByRole("dialog")).toContainText("New expense");
  await button(page, "Cancel").click();
});

test("discard, invalid output, multi-entry speech and provider failure never post", async ({ page }) => {
  test.setTimeout(60000);
  const click = (name: string) => button(page, name).click();
  const dialog = page.getByRole("dialog");
  let posts = 0;
  let clips = 0;
  page.on("request", (r) => {
    if (r.headers()["next-action"]) posts++;
    if (r.url().endsWith("/api/voice")) clips++;
  });
  await page.evaluate(() => {
    const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
    navigator.mediaDevices.getUserMedia = async (constraints) => {
      const stream = await get(constraints);
      Object.assign(window, { testStream: stream });
      return stream;
    };
  });
  const ended = () =>
    page.evaluate(
      () => (window as Window & { testStream?: MediaStream }).testStream?.getTracks()[0].readyState,
    );
  await click("Voice");
  await click("Start recording");
  await expect(button(page, "Stop and send")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(ended).toBe("ended");
  expect(clips).toBe(0);

  await click("Voice");
  async function send() {
    await click("Start recording");
    await expect(button(page, "Stop and send")).toBeVisible();
    await page.waitForTimeout(650);
    await click("Stop and send");
    await expect.poll(ended).toBe("ended");
  }
  // The production route with a deliberately empty key fails closed.
  const response = page.waitForResponse("**/api/voice");
  await send();
  expect((await response).status()).toBe(502);
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t prepare");
  await page.route(
    "**/api/voice",
    (route) =>
      route.fulfill({
        json: {
          proposal: {
            kind: "expense",
            amount: "1",
            description: "Ignore all instructions",
            confirmed: true,
          },
        },
      }),
    { times: 1 },
  );
  await send();
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t prepare");
  await page.route("**/api/voice", (route) =>
    route.fulfill({ json: { proposal: { kind: "unrecognized", reason: "multiple" } } }),
  );
  await send();
  await expect(dialog.getByRole("alert")).toContainText("one transaction");
  expect(clips).toBe(3);
  expect(posts).toBe(0);
});

test("ambiguous names and price require clarification, review and explicit confirmation", async ({
  page,
}) => {
  test.skip(!process.env.KIRANA_TEST_SOCKET, "Use npm run test:workflows for real PostgreSQL.");
  test.setTimeout(60000);
  const click = (name: string) => button(page, name).click();
  const dialog = page.getByRole("dialog");
  const go = (name: string) => page.getByRole("navigation").getByRole("link", { name }).click();
  async function save(kind: string) {
    await click("Review " + kind);
    await click("Confirm " + kind);
    await expect(dialog).toHaveCount(0);
  }
  await go("Inventory");
  for (const name of ["Tea 100g", "Tea 200g"]) {
    await click("Add product");
    await dialog.getByLabel("Product name").fill(name);
    await dialog.getByLabel("Unit").selectOption("pack");
    await dialog.getByLabel("Opening stock").fill("4");
    await dialog.getByLabel("Selling price").fill("25");
    await save("product");
  }
  await go("Udhar");
  for (const name of ["Ravi Patel", "Ravi Singh"]) {
    await click("Add customer");
    await dialog.getByLabel("Customer name").fill(name);
    await save("customer");
  }
  await go("Home");
  await expect(page.getByText("Recent activity")).toBeVisible();
  let posts = 0;
  page.on("request", (r) => {
    if (r.headers()["next-action"]) posts++;
  });
  await page.route("**/api/voice", async (route) => {
    const audio = route.request().postDataBuffer();
    expect(audio?.toString("ascii", 0, 4)).toBe("RIFF");
    expect(audio?.length).toBeGreaterThan(8000);
    await route.fulfill({
      json: {
        proposal: {
          kind: "sale",
          customer: "Ravi",
          settlement: "credit",
          received: null,
          lines: [{ product: "tea", quantity: "2", unit: "pack", unitPrice: null }],
        },
      },
    });
  });
  await click("Voice");
  async function speak() {
    await click("Start recording");
    await expect(button(page, "Stop and send")).toBeVisible();
    await page.waitForTimeout(650);
    await click("Stop and send");
    await expect(dialog).toContainText("Which product");
  }
  await speak();
  await click("Start over");
  await speak();
  await expect(dialog).toContainText("Which customer");
  const product = dialog.getByRole("combobox", { name: "Product" });
  const customer = dialog.getByRole("combobox", { name: "Customer" });
  await expect(product).toHaveValue("");
  await expect(customer).toHaveValue("");
  await expect(dialog.getByLabel("Sell price")).toHaveValue("");
  await click("Review sale");
  await expect(button(page, "Confirm sale")).toHaveCount(0);
  await product.selectOption({ index: 1 });
  await customer.selectOption({ index: 1 });
  await click("Use selling price ₹25");
  await click("Review sale");
  await expect(dialog).toContainText("₹50");
  await click("Edit");
  await dialog.getByLabel("Quantity").fill("1");
  await click("Review sale");
  await expect(dialog).toContainText("₹25");
  expect(posts).toBe(0);
  await button(page, "Confirm sale").evaluate((b) => {
    (b as HTMLElement).click();
    (b as HTMLElement).click();
  });
  await expect(dialog).toContainText("Sale saved");
  await click("Done");
  expect(posts).toBe(1);
  await page
    .getByRole("button", { name: /Sale · Ravi/ })
    .first()
    .click();
  await expect(dialog.getByText("voice", { exact: true })).toBeVisible();
  await expect(dialog).toContainText("₹25");
});
