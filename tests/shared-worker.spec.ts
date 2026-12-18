import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/shared-worker";

async function openTab(context: BrowserContext, origin = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin + PATH);
  await expect(page.getByTestId("tab-id")).not.toBeEmpty();
  return page;
}

// Browsers without SharedWorker support skip these tests instead of failing.
async function skipWithoutSupport(page: Page) {
  const supported = await page.evaluate(
    () => typeof SharedWorker !== "undefined",
  );
  test.skip(!supported, "This browser has no SharedWorker");
}

async function connected(page: Page) {
  await expect(page.getByTestId("worker-status")).toHaveText("connected", {
    timeout: 10_000,
  });
}

const peers = (page: Page, n: number, timeout = 10_000) =>
  expect(page.getByTestId("peer-count")).toHaveText(String(n), { timeout });

async function sendBurst(page: Page, count: number, bytes: number) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("send-burst").click();
}

const rows = (page: Page, table: "received-table" | "sender-table") =>
  page.getByTestId(table).getByTestId("stats-row");

test.describe("SharedWorker", () => {
  test("tabs connect to the same worker and see each other", async ({
    context,
  }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await connected(a);
    await connected(b);
    await peers(a, 1);
    await peers(b, 1);

    // One shared worker: both tabs report the same worker number.
    const idA = await a.getByTestId("worker-id").textContent();
    expect(idA).not.toBe("-");
    await expect(b.getByTestId("worker-id")).toHaveText(idA!);
  });

  test("shared state lives in the worker, so a later tab starts with it", async ({
    context,
  }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await peers(a, 1);

    for (let i = 0; i < 3; i++) await a.getByTestId("counter-add").click();
    await expect(a.getByTestId("counter")).toHaveText("3");
    await expect(b.getByTestId("counter")).toHaveText("3");

    const late = await openTab(context);
    await expect(late.getByTestId("counter")).toHaveText("3");
  });

  test("one shared connection serves every tab", async ({ context }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await peers(a, 1);

    // Wait for a few updates, then check that the connection was opened once.
    await expect(a.getByTestId("feed-n")).not.toHaveText("-");
    await expect(b.getByTestId("feed-n")).not.toHaveText(/^(-|0)$/, {
      timeout: 10_000,
    });
    await expect(a.getByTestId("feed-opened")).toHaveText("1");
    await expect(b.getByTestId("feed-opened")).toHaveText("1");
  });

  test("a message reaches the other tabs, not the sender", async ({
    context,
  }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await peers(a, 1);

    await a.getByTestId("chat-input").fill("hello through the worker");
    await a.getByTestId("chat-send").click();

    await expect(b.getByTestId("chat-message")).toContainText(
      "hello through the worker",
    );
    await expect(a.getByTestId("chat-message")).toHaveCount(1);
    await expect(a.getByTestId("chat-message")).toContainText("you:");
  });

  test("a closed tab leaves the list", async ({ context }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await peers(a, 1);

    await b.close();
    // A goodbye on pagehide removes it at once, the heartbeat timeout at the latest.
    await peers(a, 0, 15_000);
  });

  test("a tab that goes silent is removed after the heartbeat timeout", async ({
    context,
  }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    const b = await openTab(context);
    await peers(a, 1);
    await expect(a.getByTestId("removed-timeout")).toHaveText("0");

    await b.getByTestId("crash").click();
    await expect(b.getByTestId("crashed")).toBeVisible();

    await peers(a, 0, 20_000);
    await expect(a.getByTestId("removed-timeout")).toHaveText("1");
  });

  test("the worker refuses messages that are not valid", async ({
    context,
  }) => {
    const a = await openTab(context);
    await skipWithoutSupport(a);
    await connected(a);
    await expect(a.getByTestId("rejected-count")).toHaveText("0");

    await a.getByTestId("send-invalid").click();
    await expect(a.getByTestId("rejected-count")).toHaveText("1");
  });

  test("a tab on a different origin gets a different worker", async ({
    context,
    baseURL,
  }) => {
    const origin = baseURL!;
    const otherOrigin = origin.replace("localhost", "127.0.0.1");
    const a = await openTab(context, origin);
    await skipWithoutSupport(a);
    const foreign = await openTab(context, otherOrigin);
    await connected(a);
    await connected(foreign);

    await peers(a, 0);
    await peers(foreign, 0);
    const idA = await a.getByTestId("worker-id").textContent();
    await expect(foreign.getByTestId("worker-id")).not.toHaveText(idA!);
  });

  test("measures the round trip to the worker", async ({ page }, testInfo) => {
    test.setTimeout(60_000);
    await page.goto(PATH);
    await skipWithoutSupport(page);
    await connected(page);

    await page.getByTestId("measure-rtt").click();
    const result = page.getByTestId("rtt-result");
    await expect(result).toBeVisible({ timeout: 30_000 });
    await expect(result).toHaveAttribute("data-lost", "0");
    const avg = Number(await result.getAttribute("data-avg-ms"));
    const p95 = Number(await result.getAttribute("data-p95-ms"));
    expect(avg).toBeGreaterThan(0);
    expect(p95).toBeGreaterThanOrEqual(avg * 0.5);

    testInfo.annotations.push({
      type: "round trip",
      description: `avg ${avg.toFixed(2)} ms, p95 ${p95.toFixed(2)} ms`,
    });
  });

  test("a burst arrives complete and in order, for every message size", async ({
    context,
  }, testInfo) => {
    test.setTimeout(120_000);
    const sender = await openTab(context);
    await skipWithoutSupport(sender);
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(sender, 2);

    // Messages travel over a MessagePort, which delivers everything in order.
    const plan = [
      { count: 1000, bytes: 16 },
      { count: 1000, bytes: 1024 },
      { count: 200, bytes: 100 * 1024 },
      { count: 20, bytes: 1024 * 1024 },
      { count: 5, bytes: 5 * 1024 * 1024 },
    ];
    const results: {
      count: number;
      bytes: number;
      receiver: string;
      received: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];
    let run = 0;

    for (const { count, bytes } of plan) {
      await sendBurst(sender, count, bytes);
      run++;
      for (const [name, receiver] of [
        ["a", a],
        ["b", b],
      ] as const) {
        await expect(rows(receiver, "received-table")).toHaveCount(run, {
          timeout: 40_000,
        });
        const row = rows(receiver, "received-table").first(); // newest first
        await expect(row).toHaveAttribute("data-received", String(count));
        await expect(row).toHaveAttribute("data-missing", "0");
        await expect(row).toHaveAttribute("data-duplicates", "0");
        await expect(row).toHaveAttribute("data-out-of-order", "0");
        await expect(row).toHaveAttribute("data-invalid", "0");
        results.push({
          count,
          bytes,
          receiver: name,
          received: count,
          avgMs: Number(await row.getAttribute("data-avg-ms")),
          p95Ms: Number(await row.getAttribute("data-p95-ms")),
        });
      }
      // The reports travel back to the sender through the worker.
      await expect(rows(sender, "sender-table")).toHaveCount(2, {
        timeout: 40_000,
      });
    }
    await expect(rows(sender, "received-table")).toHaveCount(0);

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    mkdirSync("results", { recursive: true });
    writeFileSync(
      `results/shared-worker-burst-${testInfo.project.name}.json`,
      JSON.stringify(report, null, 2),
    );
    await testInfo.attach("burst.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });
});
