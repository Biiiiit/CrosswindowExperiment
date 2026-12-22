import { expect, test, type BrowserContext, type Page } from "@playwright/test";

// Opens an example and waits until the worker controls the window.
async function openAt(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);
  const supported = await page.evaluate(() => "serviceWorker" in navigator);
  test.skip(!supported, "This browser has no service workers");
  await expect(page.getByTestId("sw-status")).toHaveText("ready", {
    timeout: 20_000,
  });
  await expect(page.getByTestId("sw-controlled")).toHaveText("yes", {
    timeout: 20_000,
  });
  return page;
}

const JOB = "/examples/service-worker-job";
const RELOAD = "/examples/service-worker-reload";

test.describe("Service Worker use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/service-worker");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-job").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/service-worker-job$/);
    await expect(popup.getByTestId("start-job")).toBeVisible();
  });

  test("an upload goes on after the window that started it is closed", async ({
    context,
  }) => {
    const a = await openAt(context, JOB);
    const b = await openAt(context, JOB);

    await a.getByTestId("start-job").click();
    const row = b.getByTestId("job-row");
    await expect(row).toHaveCount(1, { timeout: 10_000 });
    await expect(row).toHaveAttribute("data-state", "running");

    await a.close(); // the window that started the job is gone

    await expect(row).toHaveAttribute("data-state", "done", {
      timeout: 20_000,
    });
    await expect(row).toHaveAttribute("data-progress", "100");
  });

  test("a window that opens later sees the job", async ({ context }) => {
    const a = await openAt(context, JOB);
    await a.getByTestId("job-label").fill("report.pdf");
    await a.getByTestId("start-job").click();

    const c = await openAt(context, JOB);
    // Running or already done: the worker keeps the list of jobs in memory.
    await expect(c.getByTestId("job-row")).toHaveCount(1, { timeout: 10_000 });
    await expect(c.getByTestId("job-row")).toHaveAttribute(
      "data-label",
      "report.pdf",
    );
  });

  test("the worker sends every window to its own address", async ({
    context,
  }) => {
    test.setTimeout(60_000);
    const a = await openAt(context, RELOAD);
    const b = await openAt(context, RELOAD);
    const idA = (await a.getByTestId("load-id").textContent()) ?? "";
    const idB = (await b.getByTestId("load-id").textContent()) ?? "";

    await a.getByTestId("deploy").click();

    // Both windows load again: the page load id is new.
    await expect(a.getByTestId("load-id")).not.toHaveText(idA, {
      timeout: 20_000,
    });
    await expect(b.getByTestId("load-id")).not.toHaveText(idB, {
      timeout: 20_000,
    });
    await expect(a.getByTestId("sw-controlled")).toHaveText("yes", {
      timeout: 20_000,
    });
  });
});
