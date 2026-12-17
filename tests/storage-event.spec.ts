import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/storage-event";

// Pages of one BrowserContext share localStorage, like tabs of one browser window.
async function openTab(context: BrowserContext, origin = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin + PATH);
  await expect(page.getByTestId("tab-id")).not.toBeEmpty();
  return page;
}

const peers = (page: Page, n: number, timeout = 10_000) =>
  expect(page.getByTestId("peer-count")).toHaveText(String(n), { timeout });

async function sendBurst(
  page: Page,
  count: number,
  bytes: number,
  mode: "same" | "unique",
) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("mode-select").selectOption(mode);
  await page.getByTestId("send-burst").click();
}

const firstRow = (page: Page, table: "received-table" | "sender-table") =>
  page.getByTestId(table).getByTestId("stats-row").first();

function writeResults(name: string, browser: string, report: unknown) {
  mkdirSync("results", { recursive: true });
  writeFileSync(
    `results/storage-event-${name}-${browser}.json`,
    JSON.stringify(report, null, 2),
  );
}

test.describe("storage event", () => {
  test("a message reaches the other tabs but not the tab that wrote it", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    await a.getByTestId("chat-input").fill("hello from a");
    await a.getByTestId("chat-send").click();

    await expect(b.getByTestId("chat-message")).toContainText("hello from a");
    // The writing tab adds its own line and hears no event about it.
    await expect(a.getByTestId("chat-message")).toHaveCount(1);
    await expect(a.getByTestId("chat-message")).toContainText(
      "you: hello from a",
    );
  });

  test("the same text can be sent twice, because every message is different", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    for (let i = 0; i < 2; i++) {
      await a.getByTestId("chat-input").fill("again");
      await a.getByTestId("chat-send").click();
    }
    await expect(b.getByTestId("chat-message")).toHaveCount(2);
  });

  test("saving an unchanged value gives no event", async ({ context }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    await a.getByTestId("demo-input").fill("blue");
    await a.getByTestId("demo-write").click();
    await expect(b.getByTestId("demo-events")).toHaveText("1");

    await a.getByTestId("demo-write").click(); // same value again
    await a.getByTestId("demo-input").fill("green");
    await a.getByTestId("demo-write").click();

    // Only the change to "green" arrives as the second event.
    await expect(b.getByTestId("demo-events")).toHaveText("2");
    await expect(b.getByTestId("demo-event").first()).toHaveText(
      "blue → green",
    );
    await expect(a.getByTestId("demo-writes")).toHaveText("3");
    await expect(a.getByTestId("demo-events")).toHaveText("0");
  });

  test("a tab that opens later reads the stored note, and so does a reload", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    await a.getByTestId("note-input").fill("remember the milk");
    await expect(b.getByTestId("note-input")).toHaveValue("remember the milk");

    const late = await openTab(context);
    await expect(late.getByTestId("note-input")).toHaveValue(
      "remember the milk",
    );

    await a.reload();
    await expect(a.getByTestId("note-input")).toHaveValue("remember the milk");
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

    await sender.getByTestId("chat-input").fill("same origin only");
    await sender.getByTestId("chat-send").click();
    await expect(sameOrigin.getByTestId("chat-message")).toContainText(
      "same origin only",
    );
    // The same-origin tab has heard it, so the foreign tab has had every chance.
    await expect(foreign.getByTestId("chat-message")).toHaveCount(0);
    await peers(foreign, 0);
  });

  test("a closed tab disappears from the list of tabs", async ({ context }) => {
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(a, 1);

    await b.close();
    // Removed at once when the page reports pagehide, after the timeout at the latest.
    await peers(a, 0, 15_000);
  });

  test("a burst is heard in order, without duplicates, for both key modes", async ({
    context,
  }, testInfo) => {
    const sender = await openTab(context);
    const a = await openTab(context);
    const b = await openTab(context);
    await peers(sender, 2);

    const results: {
      mode: string;
      receiver: string;
      sent: number;
      received: number;
      missing: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];
    const sent = 200;
    let runs = 0;

    for (const mode of ["same", "unique"] as const) {
      await sendBurst(sender, sent, 1024, mode);
      runs++;
      for (const [name, receiver] of [
        ["a", a],
        ["b", b],
      ] as const) {
        await expect(
          receiver.getByTestId("received-table").getByTestId("stats-row"),
        ).toHaveCount(runs, { timeout: 20_000 });
        // The newest run is listed first.
        const row = firstRow(receiver, "received-table");
        const received = Number(await row.getAttribute("data-received"));
        const missing = Number(await row.getAttribute("data-missing"));

        // Invariants that hold whatever the browser does with a fast series of changes.
        expect(received).toBeGreaterThan(0);
        expect(received + missing).toBe(sent);
        await expect(row).toHaveAttribute("data-duplicates", "0");
        await expect(row).toHaveAttribute("data-out-of-order", "0");
        await expect(row).toHaveAttribute("data-invalid", "0");

        results.push({
          mode,
          receiver: name,
          sent,
          received,
          missing,
          avgMs: Number(await row.getAttribute("data-avg-ms")),
          p95Ms: Number(await row.getAttribute("data-p95-ms")),
        });
      }
      // The sender receives the reports of both receivers, again through storage.
      await expect(
        sender.getByTestId("sender-table").getByTestId("stats-row"),
      ).toHaveCount(2, { timeout: 20_000 });
    }
    // The sender hears nothing about its own changes.
    await expect(
      sender.getByTestId("received-table").getByTestId("stats-row"),
    ).toHaveCount(0);

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    writeResults("burst", testInfo.project.name, report);
    await testInfo.attach("burst.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });

  test("records the cost of writing and the size limit", async ({
    page,
  }, testInfo) => {
    test.setTimeout(90_000);
    await page.goto(PATH);
    await expect(page.getByTestId("tab-id")).not.toBeEmpty();

    await page.getByTestId("measure-writes").click();
    const rows = page.getByTestId("write-row");
    await expect(rows).toHaveCount(4, { timeout: 30_000 });
    const writes: { bytes: number; avgMs: number }[] = [];
    for (let i = 0; i < 4; i++) {
      writes.push({
        bytes: Number(await rows.nth(i).getAttribute("data-bytes")),
        avgMs: Number(await rows.nth(i).getAttribute("data-avg-ms")),
      });
    }
    for (const w of writes) expect(Number.isFinite(w.avgMs)).toBe(true);

    await page.getByTestId("find-limit").click();
    const result = page.getByTestId("limit-result");
    await expect(result).toBeVisible({ timeout: 60_000 });
    const chars = Number(await result.getAttribute("data-chars"));
    // Every browser allows at least a few hundred thousand characters under one key.
    expect(chars).toBeGreaterThan(500_000);

    const report = {
      browser: testInfo.project.name,
      version: page.context().browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      writes,
      maxCharactersPerKey: chars,
    };
    writeResults("limits", testInfo.project.name, report);
    await testInfo.attach("limits.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(writes);
    console.log(`Largest single value: ${chars} characters`);
  });
});
