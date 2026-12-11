import { expect, test, type BrowserContext, type Page } from "@playwright/test";

async function openAt(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByTestId("ex-tab-id")).not.toBeEmpty();
  return page;
}

test.describe("Use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/broadcast-channel");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-webshop").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/webshop$/);
    await expect(popup.getByTestId("cart-count")).toBeVisible();
  });

  test("account: logging out in one window logs out the others", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/account");
    const b = await openAt(context, "/examples/account");
    await expect(b.getByTestId("account-state")).toHaveText("Logged in");

    await a.getByTestId("logout").click();
    await expect(b.getByTestId("account-state")).toHaveText("Logged out");

    const c = await openAt(context, "/examples/account"); // opened later: starts logged out
    await expect(c.getByTestId("account-state")).toHaveText("Logged out");

    await b.getByTestId("login").click();
    await expect(a.getByTestId("account-state")).toHaveText("Logged in");
  });

  test("webshop: cart and settings stay in sync", async ({ context }) => {
    const a = await openAt(context, "/examples/webshop");
    const b = await openAt(context, "/examples/webshop");

    await a.getByTestId("add-mug").click();
    await a.getByTestId("add-mug").click();
    await expect(a.getByTestId("cart-count")).toHaveText("2");
    await expect(b.getByTestId("cart-count")).toHaveText("2");
    await expect(b.getByTestId("ex-log-entry").first()).toContainText(
      "state-changed",
    );

    await b.getByTestId("vat-toggle").uncheck();
    await expect(a.getByTestId("vat-toggle")).not.toBeChecked();

    const c = await openAt(context, "/examples/webshop"); // opened later: starts with the saved cart
    await expect(c.getByTestId("cart-count")).toHaveText("2");
  });

  test("editor: the second window is read-only and can take over", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/editor");
    await expect(a.getByTestId("editor-mode")).toHaveText("Editing");
    const b = await openAt(context, "/examples/editor");
    await expect(b.getByTestId("editor-mode")).toHaveText("Read-only");

    await a.getByTestId("editor-text").fill("Hello from a");
    await expect(b.getByTestId("editor-text")).toHaveValue("Hello from a");

    await b.getByTestId("takeover").click();
    await expect(b.getByTestId("editor-mode")).toHaveText("Editing");
    await expect(a.getByTestId("editor-mode")).toHaveText("Read-only");
  });

  test("live data: one leader, and a follower takes over when it closes", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/live-data");
    await expect(a.getByTestId("role")).toHaveText("Leader");
    const b = await openAt(context, "/examples/live-data");
    await expect(b.getByTestId("role")).toHaveText("Follower");
    await expect(b.getByTestId("latest-value")).not.toHaveText("-", {
      timeout: 10_000,
    });

    await a.close();
    await expect(b.getByTestId("role")).toHaveText("Leader", {
      timeout: 15_000,
    });
  });

  test("new version: deploying in one window shows a notice in the others", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/new-version");
    const b = await openAt(context, "/examples/new-version");
    await expect(b.getByTestId("update-banner")).toHaveCount(0);

    await a.getByTestId("deploy").click();
    await expect(b.getByTestId("update-banner")).toContainText("1.1");

    await b.getByTestId("update-now").click();
    await expect(b.getByTestId("update-banner")).toHaveCount(0);
    await expect(b.getByTestId("running-version")).toHaveText("1.1");
  });
});
