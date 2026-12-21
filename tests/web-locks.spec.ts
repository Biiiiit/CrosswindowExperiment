import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

const PATH = "/poc/web-locks";

async function openTab(context: BrowserContext, origin = ""): Promise<Page> {
  const page = await context.newPage();
  await page.goto(origin + PATH);
  await expect(page.getByTestId("tab-id")).not.toBeEmpty();
  return page;
}

// Browsers without Web Locks skip these tests instead of failing.
async function skipWithoutSupport(page: Page) {
  const supported = await page.evaluate(() => "locks" in navigator);
  test.skip(!supported, "This browser has no Web Locks");
}

const role = (page: Page) => page.getByTestId("role");
const tabIdOf = async (page: Page) =>
  (await page.getByTestId("tab-id").textContent()) ?? "";
const number = async (page: Page, testId: string) =>
  Number(await page.getByTestId(testId).textContent());

/**
 * Opens `count` tabs one after the other and waits until each one is queued, so
 * that the order in which the browser grants the lock is known: first the first
 * tab, then the second, and so on. Locks are granted in the order of asking.
 */
async function openQueue(context: BrowserContext, count: number) {
  const tabs: Page[] = [];
  for (let i = 0; i < count; i++) {
    const page = await openTab(context);
    if (i === 0) {
      await skipWithoutSupport(page);
      await expect(role(page)).toHaveText("leader", { timeout: 10_000 });
    } else {
      // The browser reports the waiting requests of the whole website.
      await expect(tabs[0].getByTestId("lock-pending")).toHaveText(String(i), {
        timeout: 10_000,
      });
    }
    tabs.push(page);
  }
  return tabs;
}

function writeResults(name: string, browser: string, report: unknown) {
  mkdirSync("results", { recursive: true });
  writeFileSync(
    `results/web-locks-${name}-${browser}.json`,
    JSON.stringify(report, null, 2),
  );
}

test.describe("Web Locks + BroadcastChannel", () => {
  test("exactly one tab leads and the others wait", async ({ context }) => {
    const [a, b, c] = await openQueue(context, 3);

    await expect(role(a)).toHaveText("leader");
    await expect(role(b)).toHaveText("waiting");
    await expect(role(c)).toHaveText("waiting");

    // The browser agrees: one lock held, two requests waiting.
    await expect(a.getByTestId("lock-held")).toHaveText("1", {
      timeout: 10_000,
    });
    await expect(c.getByTestId("lock-pending")).toHaveText("2", {
      timeout: 10_000,
    });

    // Everybody knows who the leader is.
    const leaderId = await tabIdOf(a);
    await expect(a.getByTestId("leader-id")).toHaveText(leaderId);
    await expect(b.getByTestId("leader-id")).toHaveText(leaderId, {
      timeout: 10_000,
    });
    await expect(c.getByTestId("leader-id")).toHaveText(leaderId, {
      timeout: 10_000,
    });
  });

  test("only the leader makes the numbers, the others receive them", async ({
    context,
  }) => {
    const [a, b] = await openQueue(context, 2);
    await expect(b.getByTestId("feed-n")).not.toHaveText("-", {
      timeout: 10_000,
    });

    await expect
      .poll(() => number(b, "ticks-received"), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    expect(await number(b, "ticks-generated")).toBe(0);
    expect(await number(a, "ticks-generated")).toBeGreaterThanOrEqual(2);
    // A channel does not deliver a message to the tab that sent it.
    expect(await number(a, "ticks-received")).toBe(0);
    await expect(b.getByTestId("feed-from")).toHaveText(await tabIdOf(a));
  });

  test("when the leader closes, the next tab in line takes over and carries on", async ({
    context,
  }, testInfo) => {
    const [a, b, c] = await openQueue(context, 3);
    const aId = await tabIdOf(a);
    const bId = await tabIdOf(b);
    await expect(b.getByTestId("feed-n")).not.toHaveText("-", {
      timeout: 10_000,
    });
    const before = await number(b, "feed-n");

    const closedAt = Date.now();
    await a.close();

    // The lock is granted in the order of asking, so b is next.
    await expect(role(b)).toHaveText("leader", { timeout: 10_000 });
    const grantedAt = Number(await role(b).getAttribute("data-granted-at"));
    const handoverMs = grantedAt - closedAt;
    await expect(role(c)).toHaveText("waiting");

    // The numbers go on where the old leader stopped.
    await expect
      .poll(() => number(b, "feed-n"), { timeout: 10_000 })
      .toBeGreaterThan(before);
    await expect(c.getByTestId("feed-from")).toHaveText(bId, {
      timeout: 10_000,
    });
    await expect(c.getByTestId("handover-count")).toHaveText("1");
    const row = c.getByTestId("handover-row").first();
    await expect(row).toHaveAttribute("data-from", aId);
    await expect(row).toHaveAttribute("data-to", bId);
    await expect(c.getByTestId("overlap-count")).toHaveText("0");
    expect(handoverMs).toBeLessThan(5000);

    await testInfo.attach("handover.json", {
      body: JSON.stringify({ handoverMs }, null, 2),
      contentType: "application/json",
    });
  });

  test("measures the hand-over time over several leaders in a row", async ({
    context,
  }, testInfo) => {
    test.setTimeout(90_000);
    const tabs = await openQueue(context, 5);
    const results: { closed: number; handoverMs: number; gapSeenMs: number }[] =
      [];

    for (let i = 0; i < tabs.length - 1; i++) {
      const next = tabs[i + 1];
      const watcher = tabs[tabs.length - 1];
      const seenBefore = Number(
        await watcher.getByTestId("handover-count").textContent(),
      );
      const closedAt = Date.now();
      await tabs[i].close();

      await expect(role(next)).toHaveText("leader", { timeout: 10_000 });
      const grantedAt = Number(
        await role(next).getAttribute("data-granted-at"),
      );

      // Exactly one of the remaining tabs leads.
      for (const other of tabs.slice(i + 2))
        await expect(role(other)).toHaveText("waiting");

      let gapSeenMs = NaN;
      if (i < tabs.length - 2) {
        // The last tab keeps watching. It writes a line for every hand-over it sees.
        await expect(watcher.getByTestId("handover-count")).toHaveText(
          String(seenBefore + 1),
          { timeout: 10_000 },
        );
        gapSeenMs = Number(
          await watcher
            .getByTestId("handover-row")
            .first()
            .getAttribute("data-gap-ms"),
        );
      }
      results.push({
        closed: i + 1,
        handoverMs: grantedAt - closedAt,
        gapSeenMs,
      });
      expect(grantedAt - closedAt).toBeLessThan(5000);
    }

    // Two leaders at the same time must never be seen.
    await expect(tabs[tabs.length - 1].getByTestId("overlap-count")).toHaveText(
      "0",
    );

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      results,
    };
    writeResults("handover", testInfo.project.name, report);
    await testInfo.attach("handover.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.table(results);
  });

  test("giving up leadership hands the lock to the next tab", async ({
    context,
  }) => {
    const [a, b] = await openQueue(context, 2);

    await a.getByTestId("give-up").click();

    await expect(role(b)).toHaveText("leader", { timeout: 10_000 });
    await expect(role(a)).toHaveText("waiting");
    await expect(a.getByTestId("led-count")).toHaveText("1");
    // The tab that gave up has queued up again behind the new leader.
    await expect(a.getByTestId("lock-pending")).toHaveText("1", {
      timeout: 10_000,
    });
  });

  test("a request that does not want to wait gets null while the lock is held", async ({
    context,
  }) => {
    const [a, b] = await openQueue(context, 2);

    await b.getByTestId("if-available").click();
    await expect(b.getByTestId("if-available-result")).toHaveAttribute(
      "data-result",
      "busy",
    );
    // The leader itself is refused as well: the lock is exclusive.
    await a.getByTestId("if-available").click();
    await expect(a.getByTestId("if-available-result")).toHaveAttribute(
      "data-result",
      "busy",
    );
  });

  test("a tab can take the lock by force, and the old leader finds out", async ({
    context,
  }) => {
    const [a, b] = await openQueue(context, 2);
    const bId = await tabIdOf(b);

    await b.getByTestId("take-over").click();

    await expect(role(b)).toHaveText("leader", { timeout: 10_000 });
    await expect(role(a)).toHaveText("waiting");
    await expect(a.getByTestId("lost-count")).toHaveText("1");
    await expect(b.getByTestId("lost-count")).toHaveText("0");
    // The old leader stops its work and follows the new one.
    await expect(a.getByTestId("leader-id")).toHaveText(bId, {
      timeout: 10_000,
    });
  });

  test("a tab can ask the leader something, and only the leader answers", async ({
    context,
  }) => {
    const [a, b] = await openQueue(context, 2);

    await b.getByTestId("ask").click();
    const result = b.getByTestId("ask-result");
    await expect(result).toHaveAttribute("data-state", "answered", {
      timeout: 5000,
    });
    expect(Number(await result.getAttribute("data-ms"))).toBeGreaterThan(0);
    await expect(result).toContainText(await tabIdOf(a));

    await a.getByTestId("ask").click();
    await expect(a.getByTestId("ask-result")).toHaveAttribute(
      "data-state",
      "leader",
    );
  });

  test("a tab on another origin has a leader of its own", async ({
    context,
    baseURL,
  }) => {
    const origin = baseURL!;
    const otherOrigin = origin.replace("localhost", "127.0.0.1");
    const a = await openTab(context, origin);
    await skipWithoutSupport(a);
    const x = await openTab(context, otherOrigin);

    // Locks and channels belong to one origin, so both tabs are the leader.
    await expect(role(a)).toHaveText("leader", { timeout: 10_000 });
    await expect(role(x)).toHaveText("leader", { timeout: 10_000 });
    await expect
      .poll(() => number(x, "ticks-generated"), { timeout: 10_000 })
      .toBeGreaterThanOrEqual(2);
    expect(await number(a, "ticks-received")).toBe(0);
    await expect(a.getByTestId("peer-count")).toHaveText("0");
    await expect(x.getByTestId("lock-held")).toHaveText("1", {
      timeout: 10_000,
    });
  });

  test("a frozen leader keeps the lock until another tab takes it", async ({
    context,
    browserName,
  }) => {
    test.skip(
      browserName !== "chromium",
      "Freezing a tab needs the DevTools protocol of Chromium",
    );
    test.setTimeout(90_000);
    const [a, b] = await openQueue(context, 2);
    await expect(b.getByTestId("feed-n")).not.toHaveText("-", {
      timeout: 10_000,
    });

    const cdp = await context.newCDPSession(a);
    try {
      await cdp.send("Page.enable");
      await cdp.send("Page.setWebLifecycleState", { state: "frozen" });
    } catch {
      test.skip(true, "This build of Chromium cannot freeze the page");
    }

    // The numbers stop, but nothing hands the lock on.
    await expect(b.getByTestId("leader-silent")).toBeVisible({
      timeout: 20_000,
    });
    await expect(role(b)).toHaveText("waiting");

    await b.getByTestId("auto-takeover").check();
    await expect(role(b)).toHaveText("leader", { timeout: 20_000 });

    // The frozen tab finds out that it lost the lock when it wakes up.
    await cdp.send("Page.setWebLifecycleState", { state: "active" });
    await expect(a.getByTestId("lost-count")).toHaveText("1", {
      timeout: 20_000,
    });
    await expect(role(a)).toHaveText("waiting");
  });
});
