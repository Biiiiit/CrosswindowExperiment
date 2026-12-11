import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/post-message";
const frame = (page: Page) => page.frameLocator('[data-testid="ping-frame"]');

// The page looks for a second origin (127.0.0.1 locally). Wait until it has decided.
async function openPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(PATH);
  await expect(page.getByTestId("partner-status")).not.toHaveText("checking");
  return page;
}

const hasPartner = (page: Page) =>
  page.getByTestId("open-popup-partner").isEnabled();

async function openPopup(
  context: BrowserContext,
  page: Page,
  kind: "open-popup" | "open-popup-partner",
  connectedAfter: number,
): Promise<Page> {
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    page.getByTestId(kind).click(),
  ]);
  await expect(page.getByTestId("connected-count")).toHaveText(
    String(connectedAfter),
  );
  return popup;
}

async function useSandbox(page: Page) {
  const real = page.getByTestId("real-origin");
  if (await real.count()) await real.uncheck();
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
    const popup = await openPopup(context, page, "open-popup", 1);

    await page.getByTestId("text-input").fill("hello popup");
    await page.getByTestId("send-text").click();
    await expect(popup.getByTestId("ex-log")).toContainText("hello popup");
    await expect(page.getByTestId("pm-log")).toContainText("ack from popup #1");

    await popup.getByTestId("popup-text").fill("hello page");
    await popup.getByTestId("popup-send").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "text from popup #1: hello page",
    );
  });

  test("with two popups, a message reaches only the popup it is sent to", async ({
    context,
  }) => {
    const page = await openPage(context);
    const first = await openPopup(context, page, "open-popup", 1);
    const second = await openPopup(context, page, "open-popup", 2);

    await page.getByTestId("text-input").fill("only for the first");
    await page
      .getByTestId("popup-row")
      .nth(0)
      .getByTestId("send-to-popup")
      .click();
    await expect(first.getByTestId("ex-log")).toContainText(
      "only for the first",
    );
    await expect(page.getByTestId("pm-log")).toContainText("ack from popup #1");
    await expect(second.getByTestId("ex-log")).not.toContainText(
      "only for the first",
    );

    await page.getByTestId("text-input").fill("for everyone");
    await page.getByTestId("send-text").click();
    await expect(first.getByTestId("ex-log")).toContainText("for everyone");
    await expect(second.getByTestId("ex-log")).toContainText("for everyone");
  });

  test("a sandboxed frame has the opaque origin null", async ({ page }) => {
    await page.goto(PATH);
    await expect(
      page.getByTestId("real-origin").or(page.getByTestId("no-partner")),
    ).toBeVisible();
    await useSandbox(page);
    await expect(page.getByTestId("ping-frame")).toHaveAttribute(
      "sandbox",
      "allow-scripts",
    );
    await page.getByTestId("ping").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "the browser says null",
    );
    await expect(frame(page).locator("#log")).toContainText(
      "Received ping from the page",
    );
  });

  test("a frame from a real second origin reports that origin", async ({
    page,
  }) => {
    await page.goto(PATH);
    await expect(
      page.getByTestId("real-origin").or(page.getByTestId("no-partner")),
    ).toBeVisible();
    test.skip(
      (await page.getByTestId("real-origin").count()) === 0,
      "no second origin available",
    );
    await expect(page.getByTestId("real-origin")).toBeChecked();
    await expect(frame(page).locator("#o")).toHaveText(
      /^https?:\/\/(127\.0\.0\.1|[^/]+)/,
    );
    await expect(frame(page).locator("#o")).not.toHaveText("null");
    await page.getByTestId("ping").click();
    await expect(page.getByTestId("pm-log")).toContainText("pong");
    await expect(page.getByTestId("pm-log")).not.toContainText(
      "the browser says null",
    );
  });

  test("the origin check rejects the frame, and without it the balance changes", async ({
    page,
  }) => {
    await page.goto(PATH);
    await expect(
      page.getByTestId("real-origin").or(page.getByTestId("no-partner")),
    ).toBeVisible();
    await expect(page.getByTestId("balance")).toHaveText("100");

    await frame(page).getByRole("button").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "set-balance from origin",
    );
    await expect(page.getByTestId("pm-log")).toContainText("Rejected");
    await expect(page.getByTestId("balance")).toHaveText("100");

    await page.getByTestId("check-origin").uncheck();
    await frame(page).getByRole("button").click();
    await expect(page.getByTestId("balance")).toHaveText("0");
  });

  test("delivers 1,000 messages to a same-origin popup, complete and in order", async ({
    context,
  }) => {
    const page = await openPage(context);
    await openPopup(context, page, "open-popup", 1);

    await sendBurst(page, 1000, 1024);
    const row = reportRow(page);
    await expect(row).toBeVisible({ timeout: 15_000 });
    await expect(row).toHaveAttribute("data-received", "1000");
    await expect(row).toHaveAttribute("data-missing", "0");
    await expect(row).toHaveAttribute("data-out-of-order", "0");
    await expect(row).toHaveAttribute("data-duplicates", "0");
  });

  test("delivers messages to a popup on a second origin", async ({
    context,
  }) => {
    const page = await openPage(context);
    test.skip(!(await hasPartner(page)), "no second origin available");
    const popup = await openPopup(context, page, "open-popup-partner", 1);
    expect(new URL(popup.url()).origin).not.toBe(new URL(page.url()).origin);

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
    await openPopup(context, page, "open-popup", 1);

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
