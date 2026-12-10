import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/message-channel";
const trusted = (page: Page) =>
  page.frameLocator('[data-testid="trusted-frame"]');
const stranger = (page: Page) =>
  page.frameLocator('[data-testid="stranger-frame"]');
type Mode = "text" | "copy" | "transfer";

async function openPage(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(PATH);
  await expect(page.getByTestId("partner-status")).not.toHaveText("checking");
  return page;
}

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

async function sendBurst(
  page: Page,
  count: number,
  bytes: number,
  mode: Mode = "text",
) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("mode-select").selectOption(mode);
  await page.getByTestId("send-burst").click();
}

const reportRow = (page: Page) =>
  page.getByTestId("report").getByTestId("report-row");

test.describe("MessageChannel", () => {
  test("a message sent on one port comes out of the other", async ({
    page,
  }) => {
    await page.goto(PATH);
    await page.getByTestId("local-send").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      'port1 received "hello"',
    );
  });

  test("a copied buffer stays intact and a transferred buffer is moved", async ({
    page,
  }) => {
    await page.goto(PATH);
    await page.getByTestId("local-copy").click();
    await expect(page.getByTestId("len-copy")).toHaveText("1048576 to 1048576");
    await page.getByTestId("local-transfer").click();
    await expect(page.getByTestId("len-transfer")).toHaveText("1048576 to 0");
    await expect(page.getByTestId("pm-log")).toContainText(
      "port1 received a buffer of 1048576 bytes",
    );
  });

  test("a popup receives a port and then talks over it", async ({
    context,
  }) => {
    const page = await openPage(context);
    const popup = await openPopup(context, page, "open-popup", 1);
    await expect(popup.getByTestId("port-state")).toHaveText("connected");
    await expect(page.getByTestId("pm-log")).toContainText(
      "Port messages carry no origin",
    );

    await page.getByTestId("send-text").click();
    await expect(popup.getByTestId("ex-log")).toContainText(
      "over the port: hello",
    );
    await expect(page.getByTestId("pm-log")).toContainText(
      'it received "hello"',
    );

    await popup.getByTestId("popup-text").fill("hi page");
    await popup.getByTestId("popup-send").click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "popup #1 over its port: hi page",
    );
  });

  test("every popup gets a channel of its own", async ({ context }) => {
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
    await expect(second.getByTestId("ex-log")).not.toContainText(
      "only for the first",
    );

    await page.getByTestId("send-text").click();
    await expect(second.getByTestId("ex-log")).toContainText(
      "only for the first",
    );
  });

  test("commands are accepted over the private port and rejected over the window", async ({
    page,
  }) => {
    await page.goto(PATH);
    await expect(
      page.getByTestId("real-origin").or(page.getByTestId("no-partner")),
    ).toBeVisible();
    await expect(trusted(page).locator("#state")).toHaveText("connected");

    await trusted(page)
      .getByRole("button", { name: "Send a command over the port" })
      .click();
    await expect(page.getByTestId("balance")).toHaveText("0");
    await expect(page.getByTestId("pm-log")).toContainText(
      "over the private port",
    );

    await page.getByTestId("reset-balance").click();
    await trusted(page)
      .getByRole("button", { name: "Send it over the window instead" })
      .click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "over the window from the trusted frame",
    );
    await expect(page.getByTestId("balance")).toHaveText("100");

    await expect(stranger(page).locator("#state")).toHaveText("none");
    await stranger(page)
      .getByRole("button", { name: "Try to send a command" })
      .click();
    await expect(page.getByTestId("pm-log")).toContainText(
      "over the window from the stranger frame",
    );
    await expect(page.getByTestId("balance")).toHaveText("100");
  });

  test("delivers 1,000 text messages over a port, complete and in order", async ({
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
    await expect(row).toHaveAttribute("data-invalid", "0");
  });

  test("transferred buffers arrive intact", async ({ context }) => {
    const page = await openPage(context);
    await openPopup(context, page, "open-popup", 1);
    await sendBurst(page, 20, 1024 * 1024, "transfer");
    await expect(reportRow(page)).toHaveAttribute("data-received", "20", {
      timeout: 20_000,
    });
    await expect(reportRow(page)).toHaveAttribute("data-invalid", "0");
  });

  test("works with a popup on a second origin", async ({ context }) => {
    const page = await openPage(context);
    test.skip(
      !(await page.getByTestId("open-popup-partner").isEnabled()),
      "no second origin available",
    );
    const popup = await openPopup(context, page, "open-popup-partner", 1);
    expect(new URL(popup.url()).origin).not.toBe(new URL(page.url()).origin);
    await sendBurst(page, 200, 1024);
    await expect(reportRow(page)).toHaveAttribute("data-received", "200", {
      timeout: 15_000,
    });
    await expect(reportRow(page)).toHaveAttribute("data-missing", "0");
  });

  test("records latency for text, copied and transferred payloads", async ({
    context,
  }, testInfo) => {
    const page = await openPage(context);
    await openPopup(context, page, "open-popup", 1);

    const results: {
      mode: Mode;
      bytes: number;
      count: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];
    for (const mode of ["text", "copy", "transfer"] as Mode[]) {
      for (const bytes of [1024, 100 * 1024, 1024 * 1024]) {
        await sendBurst(page, 20, bytes, mode);
        const row = reportRow(page);
        await expect(row).toBeVisible({ timeout: 20_000 });
        await expect(row).toHaveAttribute("data-received", "20");
        await expect(row).toHaveAttribute("data-invalid", "0");
        results.push({
          mode,
          bytes,
          count: 20,
          avgMs: Number(await row.getAttribute("data-avg-ms")),
          p95Ms: Number(await row.getAttribute("data-p95-ms")),
        });
      }
    }

    const report = {
      mechanism: "MessageChannel",
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    mkdirSync("results", { recursive: true });
    writeFileSync(
      `results/message-channel-latency-${testInfo.project.name}.json`,
      JSON.stringify(report, null, 2),
    );
    await testInfo.attach("latency.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });
});
