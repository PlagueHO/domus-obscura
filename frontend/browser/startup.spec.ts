import { expect, test, type Page, type Route } from "@playwright/test";

function apiReads(page: Page) {
  const reads: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/")) {
      expect(request.method()).toBe("GET");
      reads.push(path);
    }
  });
  return reads;
}

test("the splash replaces the entire application until the session confirms readiness", async ({
  page,
}, testInfo) => {
  const reads = apiReads(page);
  let session!: Route;
  await page.route("**/api/session", (route) => {
    session = route;
  });
  await page.goto("/#/settings?section=music_output");
  const screen = page.locator(".startup-screen");
  await expect(screen).toBeVisible();
  await expect(screen.getByRole("heading", { level: 1 })).toHaveText("Domus Obscura");
  await expect(screen.getByRole("heading", { level: 1 })).toHaveCSS(
    "font-family",
    await page.locator("body").evaluate((element) => getComputedStyle(element).fontFamily),
  );
  await expect(screen.getByRole("status")).toHaveText("Please wait while we check the backend.");
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator(".album-selection")).toHaveCount(0);
  expect(reads).toEqual(["/api/session"]);

  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const geometry = await screen.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      return {
        width: bounds.width,
        height: bounds.height,
        pageWidth: document.documentElement.scrollWidth,
        viewport: innerWidth,
      };
    });
    expect(geometry).toEqual({ width, height: 900, pageWidth: width, viewport: width });
  }
  await expect(screen.locator(".spinner")).toHaveCSS(
    "animation-name",
    testInfo.project.name === "narrow" ? "none" : "verify-spin",
  );
  await page.setViewportSize({
    width: testInfo.project.name === "narrow" ? 375 : 1280,
    height: 900,
  });
  await testInfo.attach("Startup splash", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await session.continue();
  await expect(screen).toHaveCount(0);
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "System settings" })).toBeVisible();
  expect(page.url()).toContain("#/settings?section=music_output");
  expect(reads.filter((path) => path === "/api/session")).toHaveLength(1);
});

test("a failed connection can recover without starting application reads early", async ({
  page,
}) => {
  const reads = apiReads(page);
  let calls = 0;
  await page.route("**/api/session", async (route) => {
    if (++calls === 1) await route.abort("connectionrefused");
    else await route.continue();
  });
  await page.goto("/");
  await expect(page.getByRole("status")).toHaveText("Please wait while we check the backend.");
  expect(reads).toEqual(["/api/session"]);
  await expect(page.locator(".app-shell")).toBeVisible();
  expect(calls).toBe(2);
});

test("database busy stays visible and Retry checks only the session", async ({
  page,
}, testInfo) => {
  const reads = apiReads(page);
  let calls = 0;
  await page.route("**/api/session", async (route) => {
    calls++;
    if (calls === 1) {
      await route.fulfill({ status: 503, json: { error: "database is busy; retry later" } });
    } else {
      await route.continue();
    }
  });
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("database is busy; retry later");
  await expect(page.locator(".spinner")).toHaveCount(0);
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await expect(page.locator(".startup-screen")).toBeFocused();
  await page.waitForTimeout(1100);
  expect(reads).toEqual(["/api/session"]);
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeInViewport();
  }
  await page.setViewportSize({
    width: testInfo.project.name === "narrow" ? 375 : 1280,
    height: 900,
  });
  await testInfo.attach("Startup failure", {
    body: await page.screenshot(),
    contentType: "image/png",
  });
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".app-shell")).toBeVisible();
  expect(calls).toBe(2);
});

test("a stalled check stops after 30 seconds and explicit Retry starts a fresh check", async ({
  page,
}) => {
  await page.clock.install({ time: new Date("2026-01-01T00:00:00Z") });
  await page.clock.pauseAt(new Date("2026-01-01T00:00:01Z"));
  const reads = apiReads(page);
  let calls = 0;
  await page.route("**/api/session", async (route) => {
    if (++calls > 1) await route.continue();
  });
  await page.goto("/");
  await expect(page.locator(".spinner")).toBeVisible();
  await page.clock.fastForward(29999);
  await expect(page.locator(".spinner")).toBeVisible();
  await page.clock.fastForward(1);
  await expect(page.getByRole("alert")).toContainText("30 seconds");
  await expect(page.locator(".spinner")).toHaveCount(0);
  await page.clock.fastForward(30000);
  expect(reads).toEqual(["/api/session"]);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".app-shell")).toBeVisible();
  expect(calls).toBe(2);
});

test("an expired session shows sign-in without opening or polling the application", async ({
  page,
}) => {
  const reads = apiReads(page);
  await page.route("**/api/session", (route) =>
    route.fulfill({ status: 401, json: { error: "authentication required" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Sign in to continue" })).toBeVisible();
  const link = page.getByRole("link", { name: "Sign in with Microsoft" });
  await expect(link).toHaveAttribute("href", "/auth/login");
  await expect(page.getByRole("button", { name: "Retry", exact: true })).toHaveCount(0);
  await expect(page.locator(".spinner")).toHaveCount(0);
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await page.keyboard.press("Tab");
  await expect(link).toBeFocused();
  expect(reads).toEqual(["/api/session"]);
});

test("malformed readiness and later database failures are not hidden by startup", async ({
  page,
}) => {
  let calls = 0;
  await page.route("**/api/session", async (route) => {
    if (++calls === 1) await route.fulfill({ json: { status: "ready" } });
    else await route.continue();
  });
  await page.route("**/api/settings", (route) =>
    route.fulfill({ status: 503, json: { error: "database is busy; retry later" } }),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText("invalid session response");
  await expect(page.locator(".app-shell")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(page.locator(".app-shell")).toBeVisible();
  await expect(
    page.getByRole("alert").filter({ hasText: "database is busy" }).first(),
  ).toBeVisible();
  await expect(page.locator(".startup-screen")).toHaveCount(0);
});
