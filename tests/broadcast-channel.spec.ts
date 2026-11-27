import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/broadcast-channel";

// Pages of one BrowserContext share storage, like tabs of one browser window.
async function openTab(context: BrowserContext, origin = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin + PATH);
  await expect(page.getByTestId("tab-id")).not.toBeEmpty();
  return page;
}

const peers = (page: Page, n: number) =>
  expect(page.getByTestId("peer-count")).toHaveText(String(n), {
    timeout: 10_000,
  });

async function sendBurst(page: Page, count: number, bytes: number) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("send-burst").click();
}

const firstRow = (page: Page, table: "received-table" | "sender-table") =>
  page.getByTestId(table).getByTestId("stats-row").first();

test.describe("BroadcastChannel", () => {
  test("delivers 1,000 messages to every other tab, complete and in order", async ({
    context,
  }) => {
    const sender = await openTab(context);
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(sender, 2);

    await sendBurst(sender, 1000, 1024);

    for (const receiver of [a, b]) {
      const row = firstRow(receiver, "received-table");
      await expect(row).toBeVisible({ timeout: 15_000 });
      await expect(row).toHaveAttribute("data-received", "1000");
      await expect(row).toHaveAttribute("data-missing", "0");
      await expect(row).toHaveAttribute("data-out-of-order", "0");
      await expect(row).toHaveAttribute("data-duplicates", "0");
    }
    await expect(
      sender.getByTestId("sender-table").getByTestId("stats-row"),
    ).toHaveCount(2);
    // A channel does not receive its own messages.
    await expect(
      sender.getByTestId("received-table").getByTestId("stats-row"),
    ).toHaveCount(0);
  });

  test("does not deliver earlier messages to a tab that opens later", async ({
    context,
  }) => {
    const sender = await openTab(context);
    const early = await openTab(context);
    await peers(sender, 1);

    await sendBurst(sender, 50, 1024);
    await expect(firstRow(early, "received-table")).toBeVisible({
      timeout: 15_000,
    });

    const late = await openTab(context);
    await peers(late, 2);
    await expect(
      late.getByTestId("received-table").getByTestId("stats-row"),
    ).toHaveCount(0);
  });

  test("a tab on a different origin does not receive the messages", async ({
    context,
    baseURL,
  }) => {
    const origin = baseURL!;
    const otherOrigin = origin.replace("localhost", "127.0.0.1");
    const sender = await openTab(context, origin);
    const sameOrigin = await openTab(context, origin);
    const foreign = await openTab(context, otherOrigin);
    await peers(sender, 1);

    await sendBurst(sender, 50, 1024);
    // Once the same-origin tab has reported, the foreign tab has had every chance to receive.
    await expect(firstRow(sameOrigin, "received-table")).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      foreign.getByTestId("received-table").getByTestId("stats-row"),
    ).toHaveCount(0);
    await peers(foreign, 0);
  });

  test("a chat message reaches the other tabs", async ({ context }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    await a.getByTestId("chat-input").fill("hello from a");
    await a.getByTestId("chat-send").click();

    await expect(b.getByTestId("chat-message")).toContainText("hello from a");
    await expect(a.getByTestId("chat-message")).toContainText(
      "you: hello from a",
    );
  });

  test("records latency for increasing message sizes", async ({
    context,
  }, testInfo) => {
    const sender = await openTab(context);
    const receiver = await openTab(context);
    await peers(sender, 1);

    const sizes = [1024, 10 * 1024, 100 * 1024, 1024 * 1024];
    const results: {
      bytes: number;
      count: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];

    for (const bytes of sizes) {
      await sendBurst(sender, 20, bytes);
      await expect(
        receiver.getByTestId("received-table").getByTestId("stats-row"),
      ).toHaveCount(results.length + 1, { timeout: 20_000 });
      // The newest run is listed first.
      const row = firstRow(receiver, "received-table");
      await expect(row).toHaveAttribute("data-received", "20");
      results.push({
        bytes,
        count: 20,
        avgMs: Number(await row.getAttribute("data-avg-ms")),
        p95Ms: Number(await row.getAttribute("data-p95-ms")),
      });
    }

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    mkdirSync("results", { recursive: true });
    writeFileSync(
      `results/broadcast-channel-latency-${testInfo.project.name}.json`,
      JSON.stringify(report, null, 2),
    );
    await testInfo.attach("latency.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });
});
