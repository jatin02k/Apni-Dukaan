import { test, expect, type Page } from "@playwright/test";

// Chromium supplies a synthetic audio signal. Exercise the actual recorder,
// WAV conversion and network boundary without accessing a physical microphone.
test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

test.beforeEach(async ({ page }, info) => {
  page.setDefaultTimeout(8000);
  // No test audio should ever reach a browser vendor's speech service.
  await page.addInitScript(() => {
    Object.defineProperty(window, "SpeechRecognition", {
      configurable: true,
      writable: true,
      value: undefined,
    });
    Object.defineProperty(window, "webkitSpeechRecognition", {
      configurable: true,
      writable: true,
      value: undefined,
    });
  });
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
  await expect(button(page, "Stop recording")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect.poll(ended).toBe("ended");
  expect(clips).toBe(0);

  await click("Voice");
  await expect(dialog).toContainText("Live transcription isn’t available");
  async function send() {
    await click("Start recording");
    await expect(button(page, "Stop recording")).toBeVisible();
    await page.waitForTimeout(650);
    await click("Stop recording");
    await expect.poll(ended).toBe("ended");
    await click("Send original recording");
  }
  // The production route with a deliberately empty key fails closed.
  const response = page.waitForResponse("**/api/voice");
  await send();
  expect((await response).status()).toBe(502);
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t prepare");
  await click("Start over");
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
  await click("Start over");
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
    await expect(button(page, "Stop recording")).toBeVisible();
    await page.waitForTimeout(650);
    await click("Stop recording");
    await click("Send original recording");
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

test("live words are revised, editable and sent only on request", async ({ page }, info) => {
  const click = (name: string) => button(page, name).click();
  const dialog = page.getByRole("dialog");
  const sent: string[] = [];
  let posts = 0;
  page.on("request", (r) => {
    if (r.headers()["next-action"]) posts++;
  });
  await page.route("**/api/voice", (route) => {
    sent.push(route.request().postData()!);
    return sent.length === 1
      ? route.fulfill({ status: 502 })
      : route.fulfill({
          json: { proposal: { kind: "expense", amount: "45", description: "Delivery" } },
        });
  });
  await page.evaluate(() => {
    class Speech {
      lang = "";
      continuous = false;
      interimResults = false;
      onresult?: (event: unknown) => void;
      onend?: () => void;
      start() {
        if (!this.continuous || !this.interimResults || this.lang !== "hi-IN") throw new Error();
        this.words("पचास", false);
        window.addEventListener("revise", () => this.words("चालीस", false), { once: true });
      }
      words(amount: string, isFinal: boolean) {
        this.onresult?.({
          results: [
            { 0: { transcript: "Delivery के" }, isFinal: true },
            { 0: { transcript: amount }, isFinal },
          ],
        });
      }
      stop() {
        setTimeout(() => {
          this.words("चालीस रुपये", true);
          this.onend?.();
        }, 80);
      }
      abort() {}
    }
    Object.assign(window, { SpeechRecognition: Speech });
  });
  await click("Voice");
  await expect(button(page, "Hinglish")).toHaveAttribute("aria-pressed", "true");
  await page.screenshot({ path: info.outputPath("voice-start.png") });
  await click("Start recording");
  await expect(dialog).toContainText("Listening");
  await expect(dialog).toContainText("पचास");
  await page.evaluate(() => window.dispatchEvent(new Event("revise")));
  await expect(dialog).toContainText("चालीस");
  await expect(dialog).not.toContainText("पचास");
  expect(
    await page.evaluate(async () => {
      await document.fonts.ready;
      return Array.from(document.fonts).some(
        (face) => face.family.includes("Devanagari") && face.status === "loaded",
      );
    }),
  ).toBe(true);
  await expect(dialog.getByRole("timer")).toContainText("0:01");
  await expect(dialog.locator("canvas")).toBeVisible();
  await expect
    .poll(() =>
      dialog.locator("canvas").evaluate((c: HTMLCanvasElement) => {
        const data = c.getContext("2d")!.getImageData(0, 0, c.width, 36).data;
        return data.some((value) => value !== 0);
      }),
    )
    .toBe(true);
  await page.screenshot({ path: info.outputPath("listening.png") });
  await click("Stop recording");
  const text = dialog.getByRole("textbox", { name: "Transcript" });
  await expect(text).toHaveValue("Delivery के चालीस रुपये");
  await text.fill(" ");
  await expect(button(page, "Prepare draft from text")).toBeDisabled();
  const correction = "Delivery के 45 रुपये";
  await text.fill(correction);
  expect(sent).toHaveLength(0);
  await page.screenshot({ path: info.outputPath("transcript.png") });
  await click("Prepare draft from text");
  await expect(dialog.getByRole("alert")).toContainText("Couldn’t prepare");
  await expect(text).toHaveValue(correction);
  await click("Prepare draft from text");
  await expect(dialog).toContainText("Voice draft");
  expect(sent.map((value) => JSON.parse(value))).toEqual([
    { transcript: correction },
    { transcript: correction },
  ]);
  await click("Review expense");
  await expect(dialog).toContainText("₹45");
  await expect(button(page, "Confirm expense")).toBeVisible();
  await click("Edit");
  await click("Cancel");
  expect(posts).toBe(0);
});

test("prefixed recognition failure leaves a usable audio fallback", async ({ page }) => {
  await page.evaluate(() => {
    Object.assign(window, {
      webkitSpeechRecognition: class {
        lang = "";
        onerror?: (event: unknown) => void;
        start() {
          if (this.lang === "en-IN") this.onerror?.({ error: "not-allowed" });
        }
        abort() {}
      },
    });
  });
  const click = (name: string) => button(page, name).click();
  const dialog = page.getByRole("dialog");
  await page.route("**/api/voice", (route) => {
    expect(route.request().headers()["content-type"]).toBe("audio/wav");
    return route.fulfill({
      json: { proposal: { kind: "expense", description: "Delivery", amount: "10" } },
    });
  });
  await click("Voice");
  await click("English");
  await click("Start recording");
  await expect(dialog).toContainText("Speech recognition blocked");
  await page.waitForTimeout(650);
  await click("Stop recording");
  await click("Send original recording");
  await expect(dialog).toContainText("Voice draft");
  await click("Cancel");
});
