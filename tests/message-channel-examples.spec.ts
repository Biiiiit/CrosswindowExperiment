import { expect, test } from "@playwright/test";

test.describe("MessageChannel use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/message-channel");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-introduce").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/introduce$/);
    await expect(popup.getByTestId("page-saw")).toBeVisible();
  });

  test("introduce: two widgets talk directly and the page sees nothing", async ({
    page,
  }) => {
    await page.goto("/examples/introduce");
    const cart = page.frameLocator('[data-testid="frame-a"]');
    const recs = page.frameLocator('[data-testid="frame-b"]');
    await expect(cart.locator("#state")).toHaveText("connected");
    await expect(recs.locator("#state")).toHaveText("connected");

    await cart.getByRole("button", { name: "Add a mug" }).click();
    await expect(recs.locator("#body")).toContainText("a matching saucer");
    await expect(cart.locator("#log")).toContainText(
      "Sent over the port: added",
    );
    await expect(recs.locator("#log")).toContainText(
      "Received over the port: added mug",
    );
    await expect(page.getByTestId("page-saw")).toHaveText("0");
  });

  test("request and response: each answer comes back to its own question", async ({
    page,
  }) => {
    await page.goto("/examples/request-response");
    await expect(page.getByTestId("ask-all")).toBeEnabled();
    await page.getByTestId("ask-all").click();

    const rows = page.getByTestId("answer-row");
    await expect(rows).toHaveCount(3);
    await expect(rows.nth(0)).toContainText("17 × 23");
    await expect(rows.nth(0)).toContainText("391", { timeout: 10_000 });
    await expect(rows.nth(1)).toContainText("81");
    await expect(rows.nth(2)).toContainText("1000");

    const took = async (i: number) =>
      Number(
        (await rows.nth(i).locator("td").nth(3).textContent())?.replace(
          " ms",
          "",
        ),
      );
    expect(await took(2)).toBeLessThan(await took(0)); // the last question was answered first
  });

  test("worker: progress arrives over the channel until the job is done", async ({
    page,
  }) => {
    await page.goto("/examples/worker");
    await expect(page.getByTestId("worker-status")).toHaveText("Idle");
    await page.getByTestId("worker-start").click();
    await expect(page.getByTestId("worker-status")).toHaveText("Running");
    await expect(page.getByTestId("worker-status")).toHaveText("Done", {
      timeout: 15_000,
    });
    await expect(page.getByTestId("worker-result")).toHaveText("78498");
    await expect(page.getByTestId("worker-percent")).toHaveText("100%");
  });

  test("worker: a cancel sent over the channel stops the job", async ({
    page,
  }) => {
    await page.goto("/examples/worker");
    await page.getByTestId("worker-start").click();
    await expect(page.getByTestId("worker-percent")).not.toHaveText("0%");
    await page.getByTestId("worker-cancel").click();
    await expect(page.getByTestId("worker-status")).toHaveText("Cancelled", {
      timeout: 5_000,
    });
    await expect(page.getByTestId("worker-result")).toHaveText("-");
  });
});
