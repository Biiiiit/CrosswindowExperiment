import { expect, test, type BrowserContext, type Page } from "@playwright/test";

async function openAt(context: BrowserContext, path: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(path);
  await expect(page.getByTestId("ex-tab-id")).not.toBeEmpty();
  return page;
}

test.describe("storage event use case examples", () => {
  test("the example buttons open popup windows", async ({ context }) => {
    const page = await context.newPage();
    await page.goto("/poc/storage-event");
    const [popup] = await Promise.all([
      context.waitForEvent("page"),
      page.getByTestId("open-example-settings").click(),
    ]);
    await expect(popup).toHaveURL(/\/examples\/storage-settings$/);
    await expect(popup.getByTestId("preview")).toBeVisible();
  });

  test("logout: the key is the message, and a later window starts logged out", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-account");
    const b = await openAt(context, "/examples/storage-account");
    await expect(b.getByTestId("account-state")).toHaveText("Logged in");

    await a.getByTestId("logout").click();
    await expect(a.getByTestId("account-state")).toHaveText("Logged out");
    await expect(b.getByTestId("account-state")).toHaveText("Logged out");
    await expect(b.getByTestId("ex-log-entry").first()).toContainText(
      "example-storage-session",
    );

    const c = await openAt(context, "/examples/storage-account"); // opened later
    await expect(c.getByTestId("account-state")).toHaveText("Logged out");

    await b.getByTestId("login").click();
    await expect(a.getByTestId("account-state")).toHaveText("Logged in");
    await expect(c.getByTestId("account-state")).toHaveText("Logged in");
  });

  test("settings: preferences follow in every window and survive a reload", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-settings");
    const b = await openAt(context, "/examples/storage-settings");
    await expect(b.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "light",
    );

    await a.getByTestId("theme-select").selectOption("dark");
    await a.getByTestId("lang-select").selectOption("nl");
    await a.getByTestId("size-up").click();

    await expect(b.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "dark",
    );
    await expect(b.getByTestId("preview")).toHaveAttribute("data-lang", "nl");
    await expect(b.getByTestId("size-value")).toHaveText("18");
    await expect(b.getByTestId("preview")).toContainText("Goedemorgen");

    const c = await openAt(context, "/examples/storage-settings"); // opened later
    await expect(c.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "dark",
    );
    await expect(c.getByTestId("size-value")).toHaveText("18");

    await b.reload();
    await expect(b.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "dark",
    );
  });

  test("settings: a value that is not valid settings is rejected", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-settings");
    const b = await openAt(context, "/examples/storage-settings");
    await a.getByTestId("theme-select").selectOption("dark");
    await expect(b.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "dark",
    );

    // Another script of the same site writes something that is not a setting.
    await b.evaluate(() =>
      localStorage.setItem("example-storage-settings", "not json"),
    );

    await expect(a.getByTestId("ex-log-entry").first()).toContainText(
      "Rejected",
    );
    await expect(a.getByTestId("preview")).toHaveAttribute(
      "data-theme",
      "dark",
    );
  });

  test("refresh: one press reloads the data in the other windows", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-refresh");
    const b = await openAt(context, "/examples/storage-refresh");
    await expect(b.getByTestId("load-count")).toHaveText("1");

    await a.getByTestId("refresh-all").click();

    await expect(b.getByTestId("load-count")).toHaveText("2");
    await expect(b.getByTestId("heard-count")).toHaveText("1");
    // The sender hears nothing about its own message, so it reloads itself.
    await expect(a.getByTestId("load-count")).toHaveText("2");
    await expect(a.getByTestId("heard-count")).toHaveText("0");
    // By default the key is removed again.
    await expect(a.getByTestId("stored-value")).toHaveText("(nothing)");
  });

  test("refresh: an unchanged message is silent unless the key is removed or a counter is added", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-refresh");
    const b = await openAt(context, "/examples/storage-refresh");
    await a.getByTestId("counter-toggle").uncheck();
    await a.getByTestId("cleanup-toggle").uncheck();

    await a.getByTestId("refresh-all").click();
    await expect(b.getByTestId("heard-count")).toHaveText("1");
    await expect(a.getByTestId("stored-value")).toHaveText("refresh");

    await a.getByTestId("refresh-all").click(); // same text, key still there
    await expect(a.getByTestId("sent-count")).toHaveText("2");

    // Turning the counter on makes the next message different again.
    await a.getByTestId("counter-toggle").check();
    await a.getByTestId("refresh-all").click();
    await expect(b.getByTestId("heard-count")).toHaveText("2");
    await b.waitForTimeout(500); // give a wrongly fired second event time to show up
    await expect(b.getByTestId("heard-count")).toHaveText("2");
  });

  test("refresh: with the key removed after sending, identical messages all arrive", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-refresh");
    const b = await openAt(context, "/examples/storage-refresh");
    await a.getByTestId("counter-toggle").uncheck(); // cleanup stays on

    for (let i = 0; i < 3; i++) await a.getByTestId("refresh-all").click();

    await expect(b.getByTestId("heard-count")).toHaveText("3");
    await expect(b.getByTestId("load-count")).toHaveText("4");
  });

  test("refresh: something that is not a refresh signal is rejected", async ({
    context,
  }) => {
    const a = await openAt(context, "/examples/storage-refresh");
    const b = await openAt(context, "/examples/storage-refresh");

    await b.evaluate(() =>
      localStorage.setItem("example-storage-refresh", "drop table orders"),
    );

    await expect(a.getByTestId("ex-log-entry").first()).toContainText(
      "Rejected",
    );
    await expect(a.getByTestId("load-count")).toHaveText("1");
  });
});
