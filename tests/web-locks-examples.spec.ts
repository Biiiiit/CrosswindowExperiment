import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";

async function openAt(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByTestId("ex-tab-id")).not.toBeEmpty();
  return page;
}

const DOC = "/examples/web-locks-document";
const COUNTER = "/examples/web-locks-counter";
const mode = (page: Page) => page.getByTestId("doc-mode");

test.describe("Web Locks use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/web-locks");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-document").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/web-locks-document$/);
    await expect(popup.getByTestId("doc-mode")).toBeVisible();
  });

  test("document: one window edits, the others follow", async ({ context }) => {
    const a = await openAt(context, DOC);
    await expect(mode(a)).toHaveText("editing", { timeout: 10_000 });
    const b = await openAt(context, DOC);
    await expect(mode(b)).toHaveText("read-only", { timeout: 10_000 });
    await expect(b.getByTestId("doc-text")).not.toBeEditable();

    await a.getByTestId("doc-text").fill("Revenue grew 7%.");
    await expect(b.getByTestId("doc-text")).toHaveValue("Revenue grew 7%.");

    // A window that opens later is brought up to date by the editor.
    const c = await openAt(context, DOC);
    await expect(mode(c)).toHaveText("read-only", { timeout: 10_000 });
    await expect(c.getByTestId("doc-text")).toHaveValue("Revenue grew 7%.");
  });

  test("document: taking over by force makes the old editor read-only", async ({
    context,
  }) => {
    const a = await openAt(context, DOC);
    await expect(mode(a)).toHaveText("editing", { timeout: 10_000 });
    const b = await openAt(context, DOC);
    await expect(mode(b)).toHaveText("read-only", { timeout: 10_000 });

    await b.getByTestId("doc-take-over").click();

    await expect(mode(b)).toHaveText("editing", { timeout: 10_000 });
    await expect(mode(a)).toHaveText("read-only", { timeout: 10_000 });
    await expect(a.getByTestId("doc-text")).not.toBeEditable();
  });

  test("document: when the editor closes, exactly one other window takes over", async ({
    context,
  }) => {
    const a = await openAt(context, DOC);
    await expect(mode(a)).toHaveText("editing", { timeout: 10_000 });
    const b = await openAt(context, DOC);
    const c = await openAt(context, DOC);
    await expect(mode(b)).toHaveText("read-only", { timeout: 10_000 });
    await expect(mode(c)).toHaveText("read-only", { timeout: 10_000 });

    await a.close();

    await expect
      .poll(
        async () => {
          const modes = await Promise.all([
            mode(b).textContent(),
            mode(c).textContent(),
          ]);
          return modes.filter((m) => m === "editing").length;
        },
        { timeout: 15_000 },
      )
      .toBe(1);
  });

  test("document: stopping gives the lock to a waiting window", async ({
    context,
  }) => {
    const a = await openAt(context, DOC);
    await expect(mode(a)).toHaveText("editing", { timeout: 10_000 });
    const b = await openAt(context, DOC);
    await expect(mode(b)).toHaveText("read-only", { timeout: 10_000 });

    await a.getByTestId("doc-stop").click();

    await expect(mode(a)).toHaveText("read-only");
    await expect(mode(b)).toHaveText("editing", { timeout: 10_000 });
  });

  test("counter: with a lock around read and write, nothing is lost", async ({
    context,
  }) => {
    test.setTimeout(90_000);
    const a = await openAt(context, COUNTER);
    const b = await openAt(context, COUNTER);

    // Both windows add 100 at the same moment.
    await Promise.all([
      a.getByTestId("add-safe").click(),
      b.getByTestId("add-safe").click(),
    ]);

    await expect(a.getByTestId("expected")).toHaveText("200", {
      timeout: 60_000,
    });
    await expect(a.getByTestId("counter")).toHaveText("200", {
      timeout: 10_000,
    });
    await expect(a.getByTestId("lost")).toHaveText("0");
    await expect(b.getByTestId("counter")).toHaveText("200", {
      timeout: 10_000,
    });
  });

  test("counter: without a lock, additions can be lost", async ({
    context,
  }, testInfo) => {
    test.setTimeout(90_000);
    const a = await openAt(context, COUNTER);
    const b = await openAt(context, COUNTER);

    await Promise.all([
      a.getByTestId("add-unsafe").click(),
      b.getByTestId("add-unsafe").click(),
    ]);

    await expect(a.getByTestId("expected")).toHaveText("200", {
      timeout: 60_000,
    });
    await expect(a.getByTestId("busy")).toHaveText("idle", { timeout: 30_000 });
    await expect(b.getByTestId("busy")).toHaveText("idle", { timeout: 30_000 });
    const counter = Number(await a.getByTestId("counter").textContent());
    const lost = Number(await a.getByTestId("lost").textContent());

    // The counter can never be higher than what was added. How much is lost
    // depends on the timing of the browser, so it is recorded, not demanded.
    expect(counter).toBeLessThanOrEqual(200);
    expect(lost).toBe(200 - counter);

    const report = {
      browser: testInfo.project.name,
      version: context.browser()?.version() ?? "unknown",
      date: new Date().toISOString(),
      added: 200,
      counter,
      lost,
    };
    mkdirSync("results", { recursive: true });
    writeFileSync(
      `results/web-locks-race-${testInfo.project.name}.json`,
      JSON.stringify(report, null, 2),
    );
    await testInfo.attach("race.json", {
      body: JSON.stringify(report, null, 2),
      contentType: "application/json",
    });
    console.log(`Without a lock, ${lost} of 200 additions were lost.`);
  });

  test("counter: reset starts again from zero", async ({ context }) => {
    const a = await openAt(context, COUNTER);
    const b = await openAt(context, COUNTER);
    await a.getByTestId("add-safe").click();
    await expect(a.getByTestId("counter")).toHaveText("100", {
      timeout: 30_000,
    });

    await b.getByTestId("reset").click();

    await expect(a.getByTestId("counter")).toHaveText("0", { timeout: 10_000 });
    await expect(a.getByTestId("expected")).toHaveText("0");
  });
});
