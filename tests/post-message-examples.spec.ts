import { expect, test } from "@playwright/test";

test.describe("postMessage use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/post-message");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-login").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/login$/);
    await expect(popup.getByTestId("signin")).toBeVisible();
  });

  test("login: the popup answers the app, and a forged message is rejected", async ({
    context,
  }) => {
    const app = await context.newPage();
    await app.goto("/examples/login");
    await expect(app.getByTestId("login-state")).toHaveText("Signed out");

    const [provider] = await Promise.all([
      context.waitForEvent("page"),
      app.getByTestId("signin").click(),
    ]);
    await provider.getByTestId("allow").click();
    await expect(app.getByTestId("login-state")).toHaveText("Signed in as Sam");
    await expect.poll(() => provider.isClosed()).toBe(true);

    await app.getByTestId("signout").click();
    await app.getByTestId("forge").click();
    await expect(app.getByTestId("ex-log")).toContainText("this page itself");
    await expect(app.getByTestId("login-state")).toHaveText("Signed out");
  });

  test("login: denying access shows no user", async ({ context }) => {
    const app = await context.newPage();
    await app.goto("/examples/login");
    const [provider] = await Promise.all([
      context.waitForEvent("page"),
      app.getByTestId("signin").click(),
    ]);
    await provider.getByTestId("deny").click();
    await expect(app.getByTestId("ex-log")).toContainText("login-error");
    await expect(app.getByTestId("login-state")).toHaveText("Signed out");
  });

  test("payment: the shop receives a token and the last four digits only", async ({
    page,
  }) => {
    await page.goto("/examples/payment");
    await expect(page.getByTestId("payment-state")).toHaveText("Not paid yet.");
    await page
      .frameLocator('[data-testid="payment-frame"]')
      .getByRole("button", { name: "Pay" })
      .click();
    await expect(page.getByTestId("payment-state")).toContainText(
      "card ending in 4242",
    );
    await expect(page.getByTestId("ex-log")).not.toContainText("4242 4242");
  });

  test("embed: the widget resizes its frame and follows the theme", async ({
    page,
  }) => {
    await page.goto("/examples/embed");
    const widget = page.frameLocator('[data-testid="embed-frame"]');
    const height = async () =>
      Number(await page.getByTestId("frame-height").textContent());

    await expect.poll(height).toBeGreaterThan(120); // grew from the default to the content height
    const before = await height();
    await widget.getByRole("button", { name: "Show more" }).click();
    await expect.poll(height).toBeGreaterThan(before);

    await page.getByTestId("theme").click();
    await expect(widget.locator("body")).toHaveClass("dark");
  });
});
