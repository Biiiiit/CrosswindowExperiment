import { expect, test, type BrowserContext, type Page } from "@playwright/test";

async function openAt(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByTestId("ex-tab-id")).not.toBeEmpty();
  return page;
}

async function skipWithoutSupport(page: Page) {
  const supported = await page.evaluate(
    () => typeof SharedWorker !== "undefined",
  );
  test.skip(!supported, "This browser has no SharedWorker");
}

test.describe("SharedWorker use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/shared-worker");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-tickets").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/shared-worker-tickets$/);
    await expect(popup.getByTestId("take-number")).toBeVisible();
  });

  test("feed: every window shows the same connection, opened once", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/shared-worker-feed");
    await skipWithoutSupport(a);
    const b = await openAt(context, "/examples/shared-worker-feed");
    await expect(a.getByTestId("windows-count")).toHaveText("2");
    await expect(b.getByTestId("windows-count")).toHaveText("2");

    await expect(a.getByTestId("feed-n")).not.toHaveText(/^(-|0)$/, {
      timeout: 10_000,
    });
    await expect(b.getByTestId("feed-n")).not.toHaveText(/^(-|0)$/, {
      timeout: 10_000,
    });
    await expect(a.getByTestId("feed-opened")).toHaveText("1");
    await expect(b.getByTestId("feed-opened")).toHaveText("1");
    await expect(b.getByTestId("ex-log-entry").first()).toContainText(
      "connected",
    );
  });

  test("tickets: numbers are unique, even when windows ask at the same time", async ({
    context,
  }) => {
    const pages = [
      await openAt(context, "/examples/shared-worker-tickets"),
      await openAt(context, "/examples/shared-worker-tickets"),
      await openAt(context, "/examples/shared-worker-tickets"),
    ];
    await skipWithoutSupport(pages[0]);
    for (const p of pages)
      await expect(p.getByTestId("worker-status")).toHaveText("connected", {
        timeout: 10_000,
      });

    const each = 5;
    // All three windows press the button at once, several times.
    await Promise.all(
      pages.map(async (p) => {
        for (let i = 0; i < each; i++)
          await p.getByTestId("take-number").click();
      }),
    );
    for (const p of pages)
      await expect(p.getByTestId("my-number")).toHaveCount(each, {
        timeout: 10_000,
      });

    const all: number[] = [];
    for (const p of pages) {
      const texts = await p.getByTestId("my-number").allTextContents();
      all.push(...texts.map(Number));
    }
    expect(all).toHaveLength(pages.length * each);
    expect(new Set(all).size).toBe(all.length); // no number twice
    expect([...all].sort((x, y) => x - y)).toEqual(
      Array.from({ length: all.length }, (_, i) => i + 1),
    ); // and no gaps
    for (const p of pages)
      await expect(p.getByTestId("last-ticket")).toHaveText(String(all.length));
  });
});
