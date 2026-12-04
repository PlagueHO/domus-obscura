import { expect, test, type Page } from "@playwright/test";

const endpoint = "**/api/system/soulseek-account";
const initial = {
  available: true,
  reason: null,
  configured: false,
  username: null as string | null,
  revision: "a".repeat(64),
  request_token: null as string | null,
};

function controls(page: Page) {
  const form = page.getByRole("region", { name: "Soulseek account credentials" });
  return {
    form,
    username: form.getByLabel("Username", { exact: true }),
    password: form.getByLabel("Password", { exact: true }),
    save: page
      .getByRole("group", { name: "Settings save actions" })
      .getByRole("button", { name: "Save account", exact: true }),
  };
}

test("account saves immediately, keeps both fields visible, and retains an untouched password", async ({
  page,
}, testInfo) => {
  await page.setViewportSize({
    width: testInfo.project.name === "narrow" ? 375 : 1280,
    height: 900,
  });
  let state = { ...initial };
  const saves: unknown[] = [];
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST") {
      expect(route.request().headers()["x-domus-csrf"]).toBe("1");
      const body = route.request().postDataJSON();
      saves.push(body);
      expect(body.request_token).toMatch(/^[a-f0-9]{32}$/);
      expect(body.expected_revision).toBe(state.revision);
      state = {
        ...state,
        configured: true,
        username: body.username,
        request_token: body.request_token,
        revision: String(saves.length).repeat(64),
      };
    }
    await route.fulfill({ json: state });
  });
  await page.goto("/#/settings?section=music_acquisition");
  const { form, username, password, save } = controls(page);
  await expect(username).toBeEnabled();
  await expect(save).toBeDisabled();
  await username.fill("generated-browser-user");
  await expect(save).toBeDisabled();
  await password.fill("generated-browser-password");
  await save.click();
  await expect(form.getByText("Account saved.", { exact: true })).toBeVisible();
  await expect(username).toHaveValue("generated-browser-user");
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("placeholder", "••••••••");
  await expect(save).toBeDisabled();
  await expect(
    page.getByRole("button", {
      name: /Check account status|Restart and apply account|Cancel saved account/,
    }),
  ).toHaveCount(0);
  expect(saves[0]).toMatchObject({ password: "generated-browser-password" });
  await username.fill("generated-renamed-user");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(save).toBeDisabled();
  expect(saves[1]).toMatchObject({ username: "generated-renamed-user", password: null });
  await password.scrollIntoViewIfNeeded();
  await page.screenshot({
    path: test.info().outputPath("soulseek-account-saved.png"),
    fullPage: true,
  });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("lost account-save response is confirmed internally without another submission", async ({
  page,
}) => {
  let state = { ...initial };
  let saves = 0;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST") {
      saves++;
      const body = route.request().postDataJSON();
      state = {
        ...state,
        configured: true,
        username: body.username,
        request_token: body.request_token,
        revision: "b".repeat(64),
      };
      await route.abort("connectionreset");
    } else {
      await route.fulfill({ json: state });
    }
  });
  await page.goto("/#/settings?section=music_acquisition");
  const { form, username, password, save } = controls(page);
  await username.fill("generated-loss-user");
  await password.fill("generated-loss-password");
  await save.click();
  await expect(form.getByText("Account saved.", { exact: true })).toBeVisible();
  await expect(username).toBeVisible();
  await expect(password).toHaveValue("");
  await expect(save).toBeDisabled();
  expect(saves).toBe(1);
});

test("a refresh during save cannot replace the saved account baseline", async ({ page }) => {
  let state = { ...initial, configured: true, username: "generated-original-user" };
  let reads = 0;
  const saves: { expected_revision: string; password: string | null }[] = [];
  let releaseSave!: () => void;
  const saveGate = new Promise<void>((resolve) => {
    releaseSave = resolve;
  });
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      saves.push(body);
      await saveGate;
      state = {
        ...state,
        username: body.username,
        request_token: body.request_token,
        revision: String(saves.length).repeat(64),
      };
    } else {
      reads++;
    }
    await route.fulfill({ json: state });
  });
  await page.goto("/#/settings?section=music_acquisition");
  const { form, username, password, save } = controls(page);
  await expect(username).toHaveValue("generated-original-user");
  await username.fill("generated-overlap-user");
  await save.click();
  await expect.poll(() => saves.length).toBe(1);
  try {
    const card = page
      .locator('[data-slot="header-card"]')
      .filter({ has: page.getByRole("heading", { name: "Soulseek account", exact: true }) });
    await card.getByRole("button", { name: "Refresh settings", exact: true }).click();
    await expect.poll(() => reads).toBe(2);
    await expect(form.getByText("Loading account settings…", { exact: true })).toHaveCount(0);
  } finally {
    releaseSave();
  }
  await expect(form.getByText("Account saved.", { exact: true })).toBeVisible();
  await expect(username).toHaveValue("generated-overlap-user");
  await expect(password).toHaveValue("");
  await expect(password).toHaveAttribute("placeholder", "••••••••");
  await expect(save).toBeDisabled();
  await username.fill("generated-followup-user");
  await save.click();
  await expect(form.getByText("Account saved.", { exact: true })).toBeVisible();
  await expect(username).toHaveValue("generated-followup-user");
  await expect(save).toBeDisabled();
  expect(saves).toHaveLength(2);
  expect(saves[1]).toMatchObject({ expected_revision: "1".repeat(64), password: null });
});

test("an uncertain save retries the same request and cannot claim another browser's save", async ({
  page,
}) => {
  let state = { ...initial };
  let saves = 0;
  let original: unknown;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST") {
      const body = route.request().postDataJSON();
      if (++saves === 1) {
        original = body;
        state = {
          ...state,
          configured: true,
          username: "another-browser-user",
          request_token: "f".repeat(32),
          revision: "c".repeat(64),
        };
        await route.abort("connectionreset");
        return;
      }
      expect(body).toEqual(original);
      state = {
        ...state,
        username: body.username,
        request_token: body.request_token,
        revision: "d".repeat(64),
      };
    }
    await route.fulfill({ json: state });
  });
  await page.goto("/#/settings?section=music_acquisition");
  const { form, username, password, save } = controls(page);
  await username.fill("generated-retry-user");
  await password.fill("generated-retry-password");
  await save.click();
  await expect(form.getByText("Save is not confirmed.", { exact: false })).toBeVisible();
  await expect(form.getByText("Account saved.", { exact: true })).toHaveCount(0);
  await expect(username).toHaveValue("generated-retry-user");
  await expect(password).toHaveValue("generated-retry-password");
  await expect(save).toBeEnabled();
  await save.click();
  await expect(form.getByText("Account saved.", { exact: true })).toBeVisible();
  expect(saves).toBe(2);
});

test("a rejected save preserves both inputs and header refresh gets current account settings", async ({
  page,
}) => {
  let state = { ...initial, configured: true, username: "generated-original-user" };
  let saves = 0;
  await page.route(endpoint, async (route) => {
    if (route.request().method() === "POST") {
      saves++;
      await route.fulfill({
        status: 409,
        json: { error: "The saved account changed. Refresh settings before saving your changes." },
      });
    } else {
      await route.fulfill({ json: state });
    }
  });
  await page.goto("/#/settings?section=music_acquisition");
  const { form, username, password, save } = controls(page);
  await expect(username).toHaveValue("generated-original-user");
  await password.fill("generated-rejected-password");
  await save.click();
  await expect(form.getByRole("alert")).toContainText("The saved account changed.");
  await expect(username).toHaveValue("generated-original-user");
  await expect(password).toHaveValue("generated-rejected-password");
  state = { ...state, username: "generated-current-user", revision: "e".repeat(64) };
  const card = page
    .locator('[data-slot="header-card"]')
    .filter({ has: page.getByRole("heading", { name: "Soulseek account", exact: true }) });
  await card.getByRole("button", { name: "Refresh settings", exact: true }).click();
  await expect(username).toHaveValue("generated-current-user");
  expect(saves).toBe(1);
});
