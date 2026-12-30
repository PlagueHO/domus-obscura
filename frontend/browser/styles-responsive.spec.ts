import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";

const stylesheet = await readFile(new URL("../app/styles.css", import.meta.url), "utf8");
const font = await readFile(new URL("../app/assets/BebasNeue-Regular.ttf", import.meta.url));
const css = stylesheet.replace(
  "./assets/BebasNeue-Regular.ttf",
  `data:font/ttf;base64,${font.toString("base64")}`,
);

async function collapsedTray(page: Page, current: number, count: number) {
  await page.setContent(`
    <style>${css}</style>
    <main>
    <div style="height: 150vh"></div>
    <p id="last-content">Last page content</p>
    <section class="album-selection">
      <div class="tray-spacer" aria-hidden="true"></div>
      <div class="tray" data-open="false">
        <div class="tray-bar">
          <h2>Selected albums · ${count} / 25</h2>
          <ol class="step-rail" aria-label="Request steps">
            ${["Choose", "Prepare", "Approve each", "Start"]
              .map(
                (label, index) => `
                  <li data-state="${index === current ? "current" : index < current ? "done" : "next"}">
                    <span>${index < current ? "✓" : index + 1}</span>${label}
                  </li>`,
              )
              .join("")}
          </ol>
          <button class="button">Open selection</button>
        </div>
        <div class="tray-drawer" hidden></div>
      </div>
    </section>
    </main>
  `);
  await page.evaluate(() => document.fonts.ready);
}

test("narrow tray overrides win the cascade and reserve the collapsed height", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "narrow", "Narrow stylesheet checks");
  for (const width of [320, 390, 700]) {
    await page.setViewportSize({ width, height: 844 });
    for (const count of [1, 25]) {
      for (let current = 0; current < 4; current++) {
        await collapsedTray(page, current, count);
        await page.addStyleTag({
          content: ".tray-bar :is(h2, button) { letter-spacing: 0.12em; }",
        });
        await expect(page.locator(".tray-bar")).toHaveCSS("flex-wrap", "nowrap");
        await expect(page.locator(".tray-bar h2")).toHaveCSS("font-size", "12.75px");
        await expect(page.locator(".tray-bar .button")).toHaveCSS("white-space", "nowrap");
        await expect(page.locator(".step-rail")).toHaveCSS("flex-basis", "0px");
        await expect(page.locator(".step-rail")).toHaveCSS("overflow-x", "auto");
        await expect(page.locator(".step-rail li").first()).toHaveCSS("padding-left", "4px");
        await expect(page.locator('.step-rail li:not([data-state="current"])').first()).toHaveCSS(
          "font-size",
          "0px",
        );
        const geometry = await page.evaluate(() => {
          window.scrollTo(0, document.documentElement.scrollHeight);
          const bounds = (selector: string) =>
            document.querySelector(selector)!.getBoundingClientRect();
          const tray = bounds(".tray");
          const spacer = bounds(".tray-spacer");
          const title = bounds(".tray-bar h2");
          const rail = bounds(".step-rail");
          const button = bounds(".tray-bar .button");
          return {
            trayHeight: tray.height,
            spacerHeight: spacer.height,
            titleRight: title.right,
            railLeft: rail.left,
            railRight: rail.right,
            railWidth: rail.width,
            stepWidth: bounds('.step-rail li:not([data-state="current"])').width,
            buttonLeft: button.left,
            buttonRight: button.right,
            viewportWidth: innerWidth,
            documentWidth: document.documentElement.scrollWidth,
            lastContentBottom: bounds("#last-content").bottom,
            trayTop: tray.top,
          };
        });
        expect(geometry.trayHeight).toBe(76);
        expect(geometry.spacerHeight).toBe(geometry.trayHeight);
        expect(geometry.titleRight).toBeLessThanOrEqual(geometry.railLeft);
        expect(geometry.railRight).toBeLessThanOrEqual(geometry.buttonLeft);
        expect(geometry.railWidth).toBeGreaterThanOrEqual(geometry.stepWidth);
        expect(geometry.buttonRight).toBeLessThanOrEqual(width);
        expect(geometry.documentWidth).toBe(geometry.viewportWidth);
        expect(geometry.lastContentBottom).toBeLessThanOrEqual(geometry.trayTop);
      }
    }
  }
});

test("desktop tray uses the compact heading and keeps its rail layout", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "Desktop stylesheet checks");
  await collapsedTray(page, 2, 25);
  await expect(page.locator(".tray-bar")).toHaveCSS("flex-wrap", "wrap");
  await expect(page.locator(".tray-bar h2")).toHaveCSS("font-size", "15px");
  await expect(page.locator(".step-rail")).toHaveCSS("flex-basis", "320px");
  await expect(page.locator(".tray-spacer")).toHaveCSS("height", "84px");
  await expect(page.locator(".step-rail li").first()).toHaveCSS("padding-left", "10px");
});

test("short phone bottom bar keeps large targets and opens Manage", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "narrow", "Phone navigation checks");
  await page.setViewportSize({ width: 375, height: 480 });
  await page.goto("/");
  await page.addStyleTag({ content: css });
  const bar = page.locator(".bottom-bar");
  await expect(page.locator(".application-sidebar")).toHaveCount(0);
  const heights = (selector: string) =>
    bar
      .locator(selector)
      .evaluateAll((controls) => controls.map((control) => control.getBoundingClientRect().height));
  const main = await heights(":scope > .side-link");
  expect(main).toHaveLength(5);
  expect(main.every((height) => height >= 44)).toBe(true);
  await expect(bar.getByRole("button", { name: "Account", exact: true })).toBeInViewport({
    ratio: 1,
  });

  const manage = bar.getByRole("button", { name: "Manage", exact: true });
  await manage.press("Enter");
  await expect(bar.getByRole("link", { name: "Recovery", exact: true })).toBeInViewport({
    ratio: 1,
  });
  const menu = await heights(".bottom-menu .side-link");
  expect(menu).toHaveLength(5);
  expect(menu.every((height) => height >= 44)).toBe(true);
  await page.keyboard.press("Escape");
  await expect(bar.locator(".bottom-menu")).toBeHidden();
  await expect(manage).toBeFocused();
});

test("sidebar groups and collapse control work from the keyboard", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "narrow", "Sets its own widths");
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/");
  const sidebar = page.locator(".application-sidebar");
  await expect(sidebar).toHaveAttribute("data-collapsed", "false");

  const music = sidebar.locator('summary[aria-label="Music"]');
  const tv = sidebar.locator('summary[aria-label="TV shows"]');
  const download = sidebar.getByRole("link", { name: "Download", exact: true });
  await expect(download).toBeVisible();
  await tv.press("Enter");
  await expect(tv).toBeFocused();
  await expect(sidebar.locator('details[data-tone="tv"]')).toHaveAttribute("open", "");
  await expect(download).toBeHidden();
  await music.press("Enter");
  await expect(music).toBeFocused();
  await expect(download).toBeVisible();
  await expect(sidebar.locator("details[open]")).toHaveCount(1);

  await sidebar.getByRole("button", { name: "Collapse sidebar" }).press("Enter");
  await expect(sidebar.getByRole("button", { name: "Expand sidebar" })).toBeFocused();
  await expect(sidebar).toHaveAttribute("data-collapsed", "true");

  await page.setViewportSize({ width: 375, height: 800 });
  await expect(sidebar).toHaveCount(0);
  await expect(page.locator(".bottom-bar")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(375);
});

test("the connected selection tray keeps its collapsed page clearance at 390px", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "narrow", "Connected narrow tray geometry");
  const reset = await page.request.post("/__fixture/reset", {
    headers: { Origin: "http://127.0.0.1:4174", "x-domus-csrf": "1" },
  });
  expect(reset.ok()).toBe(true);
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === "http://127.0.0.1:4174"
      ? route.continue()
      : route.abort(),
  );
  await page.goto("/");
  await page.addStyleTag({ content: css });
  const search = page.getByRole("searchbox", { name: "Search music", exact: true });
  await search.fill("Album:Browser");
  await search.press("Enter");
  await page.getByRole("button", { name: "Select Browser Album 1", exact: true }).click();
  await expect(page.getByRole("button", { name: "Open selection", exact: true })).toBeVisible();
  await expect(page.locator(".tray-drawer")).toBeHidden();
  await page.evaluate(() => document.fonts.ready);
  const tray = await page.locator(".tray").boundingBox();
  const spacer = await page.locator(".tray-spacer").boundingBox();
  expect(tray).not.toBeNull();
  expect(spacer).not.toBeNull();
  expect(tray!.height).toBe(76);
  expect(spacer!.height).toBe(tray!.height);
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  const selection = await page.locator(".album-choice").last().boundingBox();
  expect(selection).not.toBeNull();
  expect(selection!.y + selection!.height).toBeLessThanOrEqual(tray!.y);
});
