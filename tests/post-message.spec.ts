import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/post-message";
const frame = (page: Page) => page.frameLocator('[data-testid="ping-frame"]');

async function openPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(PATH);
  await expect(page.getByTestId("open-popup")).toBeVisible();
  return page;
}

async function openPopup(context: BrowserContext, page: Page): Promise<Page> {
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.getByTestId("open-popup").click(),
  ]);
  await expect(page.getByTestId("popup-status")).toHaveText("Connected");
  return popup;
}

async function sendBurst(page: Page, count: number, bytes: number) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("send-burst").click();
}

const reportRow = (page: Page) =>
  page.getByTestId("report").getByTestId("report-row");

test.describe("window.postMessage", () => {
  test("a page and its popup exchange messages in both directions", async ({
    context,
  }) => {
    const page = await openPage(context);
    const popup = await openPopup(context, page);

    await page.getByTestId("text-input").fill("hello popup");
    await page.getByTestId("send-text").click();
    await expect(popup.getByTestId("ex-log")).toContainText("hello popup");
    await expect(page.getByTestId("pm-log")).toContainText("ack");

    await popup.getByTestId("popup-text").fill("hello page");
    await popup.getByTestId("popup-send").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "text from the popup: hello page",
    );
  });

  test("a sandboxed frame has the opaque origin null", async ({ page }) => {
    await page.goto(PATH);
    await expect(frame(page).locator("#o")).toHaveText("null");
    await page.getByTestId("ping").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "the browser says null",
    );
  });

  test("the origin check rejects the frame, and without it the balance changes", async ({
    page,
  }) => {
    await page.goto(PATH);
    await expect(page.getByTestId("balance")).toHaveText("100");

    await frame(page).getByRole("button").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      'set-balance from origin "null"',
    );
    await expect(page.getByTestId("balance")).toHaveText("100");

    await page.getByTestId("check-origin").uncheck();
    await frame(page).getByRole("button").click();
    await expect(page.getByTestId("balance")).toHaveText("0");
  });

  test("delivers 1,000 messages to the popup, complete and in order", async ({
    context,
  }) => {
    const page = await openPage(context);
    await openPopup(context, page);

    await sendBurst(page, 1000, 1024);
    const row = reportRow(page);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveAttribute("data-received", "1000");
    await expect(row).toHaveAttribute("data-missing", "0");
    await expect(row).toHaveAttribute("data-out-of-order", "0");
    await expect(row).toHaveAttribute("data-duplicates", "0");
  });

  test("works across origins (localhost to 127.0.0.1)", async ({
    context,
    baseURL,
  }) => {
    test.skip(
      !baseURL?.includes("localhost"),
      "needs the dev server on localhost",
    );
    const page = await openPage(context);
    await page.getByTestId("cross-origin").check();
    const popup = await openPopup(context, page);
    expect(new URL(popup.url()).hostname).toBe("127.0.0.1");

    await sendBurst(page, 200, 1024);
    await expect(reportRow(page)).toHaveAttribute("data-received", "200", {
      timeout: 15_000,
    });
    await expect(reportRow(page)).toHaveAttribute("data-missing", "0");
  });

  test("records latency for increasing message sizes", async ({
    context,
  }, testInfo) => {
    const page = await openPage(context);
    await openPopup(context, page);

    const results: {
      bytes: number;
      count: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];
    for (const bytes of [1024, 10 * 1024, 100 * 1024, 1024 * 1024]) {
      await sendBurst(page, 20, bytes);
      const row = reportRow(page);
      await expect(row).toBeVisible({ timeout: 20_000 });
      await expect(row).toHaveAttribute("data-received", "20");
      results.push({
        bytes,
        count: 20,
        avgMs: Number(await row.getAttribute("data-avg-ms")),
        p95Ms: Number(await row.getAttribute("data-p95-ms")),
      });
    }

    const report = {
      mechanism: "postMessage",
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    mkdirSync("results", { recursive: true });
    writeFileSync(
      `results/post-message-latency-${testInfo.project.name}.json`,
      JSON.stringify(report, null, 2),
    );
    await testInfo.attach("latency.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });
});
