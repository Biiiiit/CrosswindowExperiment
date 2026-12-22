import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/service-worker";

// Opens the page and waits until the worker is registered and controls it.
async function openTab(context: BrowserContext, origin = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin + PATH);
  const supported = await page.evaluate(() => "serviceWorker" in navigator);
  test.skip(!supported, "This browser has no service workers");
  await expect(page.getByTestId("sw-status")).toHaveText("ready", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("sw-controlled")).toHaveText("yes", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("instance-id")).not.toHaveText("-", {
    timeout: 10_000,
  });
  return page;
}

const text = async (page: Page, testId: string) =>
  (await page.getByTestId(testId).textContent()) ?? "";

async function sendBurst(page: Page, count: number, bytes: number) {
  await page.getByTestId("count-input").fill(String(count));
  await page.getByTestId("size-select").selectOption(String(bytes));
  await page.getByTestId("send-burst").click();
}

function writeResults(name: string, browser: string, report: unknown) {
  mkdirSync("results", { recursive: true });
  writeFileSync(
    `results/service-worker-${name}-${browser}.json`,
    JSON.stringify(report, null, 2),
  );
}

test.describe("Service Worker messaging", () => {
  test("the page is controlled by one worker that all tabs share", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);

    await expect(a.getByTestId("sw-version")).toHaveText("1");
    // Same worker, same instance: both tabs talk to one worker.
    expect(await text(a, "instance-id")).toBe(await text(b, "instance-id"));
  });

  test("the worker lists its windows, and a closed window disappears at once", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);

    // The worker tells the others when a window opens.
    await expect(a.getByTestId("window-count")).toHaveText("2", {
      timeout: 10_000,
    });
    await expect(a.getByTestId("window-list")).toContainText("you:");

    await b.close();
    // No heartbeat: the worker asks the browser, which only lists live windows.
    await a.getByTestId("refresh").click();
    await expect(a.getByTestId("window-count")).toHaveText("1", {
      timeout: 10_000,
    });
  });

  test("a message reaches the other windows but not the sender", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);

    await a.getByTestId("chat-input").fill("hello through the worker");
    await a.getByTestId("chat-send").click();

    await expect(b.getByTestId("chat-message")).toContainText(
      "hello through the worker",
    );
    await expect(a.getByTestId("chat-message")).toHaveCount(1); // only its own line
  });

  test("the counters are shared, and the worker refuses invalid messages", async ({
    context,
  }) => {
    const a = await openTab(context);
    const b = await openTab(context);

    for (let i = 0; i < 3; i++) await a.getByTestId("count").click();
    for (const page of [a, b]) {
      await expect(page.getByTestId("count-memory")).toHaveText("3", {
        timeout: 10_000,
      });
      await expect(page.getByTestId("count-stored")).toHaveText("3");
    }

    await b.getByTestId("send-invalid").click();
    await expect(b.getByTestId("rejected-count")).toHaveText("1", {
      timeout: 10_000,
    });
  });

  test("a stopped worker loses its memory but not what it saved", async ({
    context,
    browserName,
  }, testInfo) => {
    test.skip(
      browserName !== "chromium",
      "Stopping the worker needs the DevTools protocol of Chromium",
    );
    const a = await openTab(context);
    for (let i = 0; i < 3; i++) await a.getByTestId("count").click();
    await expect(a.getByTestId("count-memory")).toHaveText("3", {
      timeout: 10_000,
    });
    await expect(a.getByTestId("count-stored")).toHaveText("3");
    const instanceBefore = await text(a, "instance-id");

    const cdp = await context.newCDPSession(a);
    try {
      await cdp.send("ServiceWorker.enable");
      await cdp.send("ServiceWorker.stopAllWorkers");
    } catch {
      test.skip(true, "This build of Chromium cannot stop the worker");
    }

    // The first message after the stop has to start the worker again.
    const last = a.getByTestId("rtt-last");
    await a.getByTestId("ping-once").click();
    await expect(last).not.toHaveAttribute("data-ms", "", { timeout: 15_000 });
    const coldMs = Number(await last.getAttribute("data-ms"));
    const coldText = await last.textContent();

    await a.getByTestId("ping-once").click();
    await expect(last).not.toHaveText(coldText ?? "", { timeout: 15_000 });
    const warmMs = Number(await last.getAttribute("data-ms"));

    // The browser started a new instance of the worker.
    await expect(a.getByTestId("restarts-seen")).toHaveText("1");
    await a.getByTestId("count").click();
    await expect(a.getByTestId("count-memory")).toHaveText("1", {
      timeout: 10_000,
    });
    await expect(a.getByTestId("count-stored")).toHaveText("4");
    expect(await text(a, "instance-id")).toBe(instanceBefore); // only refreshed by info

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      coldPingMs: coldMs,
      warmPingMs: warmMs,
      memoryCounterAfterRestart: 1,
      storedCounterAfterRestart: 4,
    };
    writeResults("wakeup", testInfo.project.name, report);
    await testInfo.attach("wakeup.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.log(
      `Cold ping ${coldMs.toFixed(1)} ms, warm ping ${warmMs.toFixed(1)} ms`,
    );
  });

  test("measures the round trip over a MessageChannel", async ({
    context,
  }, testInfo) => {
    test.setTimeout(60_000);
    const a = await openTab(context);

    await a.getByTestId("ping-many").click();
    await expect(a.getByTestId("rtt-count")).toHaveText("100", {
      timeout: 40_000,
    });
    const avg = Number(await text(a, "rtt-avg"));
    const p95 = Number(await text(a, "rtt-p95"));
    const first = Number(await text(a, "rtt-first"));
    expect(avg).toBeGreaterThan(0);

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      pings: 100,
      firstMs: first,
      avgMs: avg,
      p95Ms: p95,
      maxMs: Number(await text(a, "rtt-max")),
    };
    writeResults("ping", testInfo.project.name, report);
    await testInfo.attach("ping.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table([report]);
  });

  test("a burst is passed on in order, without duplicates", async ({
    context,
  }, testInfo) => {
    const sender = await openTab(context);
    const a = await openTab(context);
    const b = await openTab(context);
    await expect(sender.getByTestId("window-count")).toHaveText("3", {
      timeout: 10_000,
    });

    const sent = 200;
    await sendBurst(sender, sent, 1024);

    const results: {
      receiver: string;
      sent: number;
      received: number;
      missing: number;
      avgMs: number;
      p95Ms: number;
    }[] = [];
    for (const [name, receiver] of [
      ["a", a],
      ["b", b],
    ] as const) {
      const row = receiver
        .getByTestId("received-table")
        .getByTestId("stats-row")
        .first();
      await expect(row).toBeVisible({ timeout: 20_000 });
      const received = Number(await row.getAttribute("data-received"));
      const missing = Number(await row.getAttribute("data-missing"));

      expect(received).toBeGreaterThan(0);
      expect(received + missing).toBe(sent);
      await expect(row).toHaveAttribute("data-duplicates", "0");
      await expect(row).toHaveAttribute("data-out-of-order", "0");
      await expect(row).toHaveAttribute("data-invalid", "0");
      results.push({
        receiver: name,
        sent,
        received,
        missing,
        avgMs: Number(await row.getAttribute("data-avg-ms")),
        p95Ms: Number(await row.getAttribute("data-p95-ms")),
      });
    }
    // Both receivers report back to the sender, again through the worker.
    await expect(
      sender.getByTestId("sender-table").getByTestId("stats-row"),
    ).toHaveCount(2, { timeout: 20_000 });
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

  test("a tab on another origin gets a worker of its own", async ({
    context,
    baseURL,
  }) => {
    const origin = baseURL!;
    const otherOrigin = origin.replace("localhost", "127.0.0.1");
    const a = await openTab(context, origin);
    const x = await openTab(context, otherOrigin);

    expect(await text(x, "instance-id")).not.toBe(await text(a, "instance-id"));
    await x.getByTestId("refresh").click();
    await expect(x.getByTestId("window-count")).toHaveText("1", {
      timeout: 10_000,
    });
    await a.getByTestId("refresh").click();
    await expect(a.getByTestId("window-count")).toHaveText("1", {
      timeout: 10_000,
    });
  });
});
