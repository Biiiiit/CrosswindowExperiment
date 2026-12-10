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
    await expect(
      app.getByTestId("real-origin").or(app.getByTestId("no-partner")),
    ).toBeVisible();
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
    await expect(
      app.getByTestId("real-origin").or(app.getByTestId("no-partner")),
    ).toBeVisible();
    const [provider] = await Promise.all([
      context.waitForEvent("page"),
      app.getByTestId("signin").click(),
    ]);
    await provider.getByTestId("deny").click();
    await expect(app.getByTestId("ex-log")).toContainText("login-error");
    await expect(app.getByTestId("login-state")).toHaveText("Signed out");
  });

  test("payment: the shop sets the amount in the frame, and gets a token back", async ({
    page,
  }) => {
    await page.goto("/examples/payment");
    const form = page.frameLocator('[data-testid="payment-frame"]');
    await expect(page.getByTestId("payment-state")).toHaveText("Not paid yet.");

    // The frame only knows the price because the shop sent it.
    await expect(
      form.getByRole("button", { name: "Pay €24.00" }),
    ).toBeVisible();
    await page.getByTestId("gift-wrap").click();
    await expect(page.getByTestId("order-total")).toHaveText("29.00");
    await expect(
      form.getByRole("button", { name: "Pay €29.00" }),
    ).toBeVisible();
    await expect(form.locator("#log")).toContainText("amount = 29.00");

    await form.getByRole("button", { name: "Pay €29.00" }).click();
    await expect(page.getByTestId("payment-state")).toContainText(
      "card ending in 4242",
    );
    await expect(page.getByTestId("ex-log")).not.toContainText("4242 4242");
  });

  test("embed: page and widget influence each other", async ({ page }) => {
    await page.goto("/examples/embed");
    const widget = page.frameLocator('[data-testid="embed-frame"]');
    const height = async () =>
      Number(await page.getByTestId("frame-height").textContent());

    // Page to widget: the greeting and the theme exist only because the page sent them.
    await expect(widget.locator("#hello")).toHaveText("Hello, Sam!");
    await page.getByTestId("visitor-name").fill("Robin");
    await expect(widget.locator("#hello")).toHaveText("Hello, Robin!");
    await page.getByTestId("theme").click();
    await expect(widget.locator("body")).toHaveClass("dark");

    // Widget to page: its height and its question arrive as messages.
    await expect.poll(height).toBeGreaterThan(120);
    const before = await height();
    await widget.getByRole("button", { name: "Show more" }).click();
    await expect.poll(height).toBeGreaterThan(before);
    await widget.getByRole("button", { name: "Ask a question" }).click();
    await expect(page.getByTestId("questions")).toContainText(
      "Do you ship abroad?",
    );
  });
});
