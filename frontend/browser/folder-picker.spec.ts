import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const reset = await page.request.post("/__fixture/reset", {
    headers: { Origin: "http://127.0.0.1:4174", "x-domus-csrf": "1" },
    data: {},
  });
  expect(reset.ok()).toBe(true);
});

test("the component library shows both inset subcard uses", async ({ page }) => {
  await page.goto("/#/components");
  const example = page.getByRole("region", { name: "Inset subcard", exact: true });
  const formGroup = page.getByRole("group", { name: "Inset form group", exact: true });
  await expect(example).toHaveClass("inset-subcard");
  await expect(formGroup).toHaveClass("inset-subcard");
  await expect(formGroup.getByRole("switch", { name: "Accept lossless audio" })).toBeChecked();
  await formGroup.getByRole("switch", { name: "Accept lossless audio" }).uncheck();
  await expect(formGroup.getByRole("switch", { name: "Accept lossless audio" })).not.toBeChecked();
});

test("subcard headers support compact text and icon actions", async ({ page }) => {
  await page.goto("/#/components");
  const withActions = page.getByRole("region", { name: "Backup libraries", exact: true });
  const withoutAction = page.getByRole("region", { name: "Empty list", exact: true });
  const withText = page.getByRole("region", { name: "Text action", exact: true });
  const textButton = withText.getByRole("button", { name: "Add backup", exact: true });
  const iconButton = withActions.getByRole("button", { name: "Refresh example", exact: true });
  const headerIcon = page.getByRole("link", { name: "Open Library scans", exact: true });
  for (const label of ["Add example", "Edit example", "Refresh example"]) {
    const button = withActions.getByRole("button", { name: label, exact: true });
    await expect(button).toHaveAttribute("title", label);
    await expect(button.locator("svg")).toBeVisible();
  }
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const textBox = (await textButton.boundingBox())!;
    const iconBox = (await iconButton.boundingBox())!;
    const headerIconBox = (await headerIcon.boundingBox())!;
    const actionHeader = (await withActions.locator(".subcard-header").boundingBox())!;
    const emptyHeader = (await withoutAction.locator(".subcard-header").boundingBox())!;
    const textHeader = (await withText.locator(".subcard-header").boundingBox())!;
    expect(textBox.height).toBe(28);
    expect(iconBox.width).toBe(28);
    expect(iconBox.height).toBe(28);
    expect(iconBox.height).toBe(headerIconBox.height);
    expect(actionHeader.height).toBeCloseTo(emptyHeader.height);
    expect(textHeader.height).toBeCloseTo(emptyHeader.height);
    expect(iconBox.x + iconBox.width).toBeLessThanOrEqual(actionHeader.x + actionHeader.width);
    if (width === 375 || width === 1280) {
      await withActions.scrollIntoViewIfNeeded();
      await page.screenshot({ path: test.info().outputPath(`subcard-icons-${width}.png`) });
    }
  }
});

test("folder selection uses the backend, pages safely, and does not approve a library", async ({
  page,
}) => {
  const root = "D:\\Generated-folders\\A very long generated folder name for responsive layout";
  const album = `${root}\\Albums`;
  let inspections = 0;
  let closes = 0;
  await page.route("**/api/library/primary/**", async (route) => {
    if (route.request().url().endsWith("/control")) {
      await route.fulfill({ json: { available: true, reason: null, pending_change_id: null } });
    } else {
      inspections++;
      await route.fulfill({ status: 409, json: { error: "Separate inspection required." } });
    }
  });
  await page.route("**/api/system/folders/**", async (route) => {
    if (route.request().url().endsWith("/roots")) {
      await route.fulfill({ json: ["D:\\"] });
      return;
    }
    expect(route.request().headers()["x-domus-csrf"]).toBe("1");
    const body = route.request().postDataJSON();
    if (route.request().url().endsWith("/close")) {
      closes++;
      await route.fulfill({ status: 204 });
      return;
    }
    if (body.path === album) {
      expect(body.expected_identity).toBe("album-id");
      await route.fulfill({
        json: {
          path: album,
          identity: "album-id",
          parent_path: root,
          entries: [],
          next_cursor: null,
        },
      });
    } else {
      expect(body.path).toBe(root);
      await route.fulfill({
        json: {
          path: root,
          identity: "root-id",
          parent_path: "D:\\",
          entries: body.cursor
            ? [
                {
                  name: "Backup",
                  path: `${root}\\Backup`,
                  identity: "backup-id",
                  unavailable_reason: null,
                },
              ]
            : [
                { name: "Albums", path: album, identity: "album-id", unavailable_reason: null },
                {
                  name: "Private storage",
                  path: `${root}\\private`,
                  identity: null,
                  unavailable_reason: "Private application storage.",
                },
              ],
          next_cursor: body.cursor ? null : "page-2",
        },
      });
    }
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Change primary folder" })
    .getByLabel("Location")
    .fill(root);
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  const currentFolder = dialog.getByRole("region", { name: "Current folder", exact: true });
  await expect(currentFolder.locator(".library-folder-path")).toHaveText(root);
  await expect(currentFolder).toHaveClass("inset-subcard");
  await expect(currentFolder.getByRole("heading", { name: "Current folder" })).toBeVisible();
  await expect(currentFolder.getByRole("button")).toHaveCount(0);
  await expect(dialog.getByText("Local drives and network shares")).toHaveCount(0);
  await expect(dialog.getByLabel("Host folder path")).toHaveCount(0);
  const folderCard = dialog.getByRole("region", { name: "Folders", exact: true });
  const parent = folderCard.getByRole("button", { name: "Parent folder", exact: true });
  const refresh = folderCard.getByRole("button", { name: "Refresh folder", exact: true });
  await expect(dialog.getByRole("combobox", { name: "Drive", exact: true })).toHaveValue("D:\\");
  await expect(dialog.getByRole("button", { name: "Choose starting folder" })).toHaveCount(0);
  await expect(dialog.locator(".dialog-title")).toHaveCSS(
    "background-image",
    await page
      .locator(".settings-title")
      .evaluate((element) => getComputedStyle(element).backgroundImage),
  );
  await expect(dialog.locator(".dialog-footer")).toHaveCSS(
    "background-image",
    await page
      .locator(".settings-save-footer")
      .evaluate((element) => getComputedStyle(element).backgroundImage),
  );
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toHaveAttribute(
    "data-width",
    "medium",
  );
  const selectFolder = dialog.getByRole("button", { name: "Select", exact: true });
  const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
  await expect(selectFolder).toHaveAttribute("data-width", "medium");
  await expect(selectFolder.locator(".button-icon svg")).toBeVisible();
  await expect(cancel.locator(".button-icon svg")).toBeVisible();
  expect((await selectFolder.boundingBox())!.width).toBeCloseTo(
    (await cancel.boundingBox())!.width,
  );
  expect((await selectFolder.boundingBox())!.height).toBeCloseTo(
    (await cancel.boundingBox())!.height,
  );
  await expect(folderCard).toHaveClass("subcard");
  await expect(parent).toHaveAttribute("title", "Parent folder");
  await expect(refresh).toHaveAttribute("title", "Refresh folder");
  await expect(parent).toHaveText("");
  await expect(refresh).toHaveText("");
  await expect(parent.locator("svg")).toBeVisible();
  await expect(refresh.locator("svg")).toBeVisible();
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const pathBox = (await currentFolder.locator(".library-folder-path").boundingBox())!;
    const parentBox = (await parent.boundingBox())!;
    const cardBox = (await folderCard.boundingBox())!;
    const refreshBox = (await refresh.boundingBox())!;
    expect(parentBox.width).toBe(28);
    expect(parentBox.height).toBe(28);
    const contentBox = (await dialog.locator(".dialog-content").boundingBox())!;
    const descriptionBox = (await dialog.locator(".dialog-heading p").boundingBox())!;
    const footerBox = (await dialog.locator(".dialog-footer").boundingBox())!;
    expect(descriptionBox.width).toBeCloseTo(contentBox.width);
    expect(Math.abs(contentBox.y + contentBox.height - footerBox.y)).toBeLessThan(2);
    expect(cardBox.y).toBeGreaterThanOrEqual(pathBox.y + pathBox.height);
    expect(parentBox.y).toBeGreaterThanOrEqual(cardBox.y);
    expect(parentBox.x + parentBox.width).toBeLessThanOrEqual(refreshBox.x);
    expect(parentBox.width).toBe(refreshBox.width);
    expect(parentBox.height).toBe(refreshBox.height);
    expect(await dialog.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath(`folder-picker-layout-${width}.png`) });
  }
  await page.setViewportSize({ width: 375, height: 500 });
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await page.screenshot({ path: test.info().outputPath("folder-picker-short.png") });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await expect(
    dialog.getByRole("treeitem", { name: "Private storage", exact: false }),
  ).toHaveAttribute("aria-disabled", "true");
  await dialog.getByRole("button", { name: "Load more folders" }).click();
  await expect(dialog.getByRole("treeitem", { name: "Backup", exact: true })).toBeVisible();
  await expect(dialog.getByRole("treeitem", { name: "Albums", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeInViewport({
    ratio: 1,
  });
  await page.screenshot({ path: test.info().outputPath("folder-picker.png") });
  await dialog.getByRole("treeitem", { name: "Albums", exact: true }).click();
  await expect(currentFolder.locator(".library-folder-path")).toHaveText(album);
  await parent.focus();
  await parent.press("Enter");
  await expect(currentFolder.locator(".library-folder-path")).toHaveText(root);
  await dialog.getByRole("treeitem", { name: "Albums", exact: true }).click();
  await expect(currentFolder.locator(".library-folder-path")).toHaveText(album);
  await dialog.getByRole("button", { name: "Select", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("dialog", { name: "Change primary folder" }).getByLabel("Location"),
  ).toHaveValue(album);
  await expect(page.getByRole("button", { name: "Browse…", exact: true })).toBeFocused();
  expect(inspections).toBe(0);
  expect(closes).toBe(1);
});

test("a failed refresh clears selection and closing releases the retained listing", async ({
  page,
}) => {
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  let reads = 0;
  let closes = 0;
  await page.route("**/api/system/folders/**", async (route) => {
    if (route.request().url().endsWith("/roots")) {
      await route.fulfill({ json: ["D:\\"] });
      return;
    }
    if (route.request().url().endsWith("/close")) {
      closes++;
      await route.fulfill({ status: 204 });
    } else if (route.request().postDataJSON().path === "D:\\") {
      await route.fulfill({
        json: {
          path: "D:\\",
          identity: "drive-id",
          parent_path: null,
          entries: [],
          next_cursor: null,
        },
      });
    } else if (reads++ === 0) {
      await route.fulfill({
        json: {
          path: "D:\\Generated",
          identity: "root-id",
          parent_path: "D:\\",
          entries: [],
          next_cursor: "page-2",
        },
      });
    } else {
      await route.fulfill({
        status: 409,
        json: { error: "Folder contents changed. Reload this folder." },
      });
    }
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Change primary folder" })
    .getByLabel("Location")
    .fill("D:\\Generated");
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  await dialog.getByRole("button", { name: "Refresh folder", exact: true }).click();
  await expect(
    dialog.getByText("Folder contents changed. Reload this folder.", { exact: true }),
  ).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Return to previous folder", exact: true }).click();
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText("D:\\");
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("dialog", { name: "Change primary folder" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Browse…", exact: true })).toBeFocused();
  await expect(page.getByRole("dialog", { name: "System Settings" })).toBeVisible();
  expect(closes).toBe(1);
});

for (const [root, missing] of [
  ["C:\\", "C:\\Missing"],
  ["/", "/missing"],
] as const) {
  test(`a failed starting folder can return to ${root}`, async ({ page }) => {
    const browsed: string[] = [];
    await page.route("**/api/library/primary/control", (route) =>
      route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
    );
    await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: [root] }));
    await page.route("**/api/system/folders/browse", async (route) => {
      const { path, expected_identity } = route.request().postDataJSON();
      browsed.push(path);
      expect(expected_identity).toBeNull();
      if (path === missing) {
        await route.fulfill({ status: 404, json: { error: "Folder not found." } });
      } else {
        expect(path).toBe(root);
        await route.fulfill({
          json: { path, identity: "root-id", parent_path: null, entries: [], next_cursor: null },
        });
      }
    });
    await page.goto("/#/settings?section=music_roots");
    await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Change primary folder" })
      .getByLabel("Location")
      .fill(missing);
    await page.getByRole("button", { name: "Browse…", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Choose a folder" });
    await expect(dialog.getByText("Folder not found.", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Open starting folder", exact: true }).click();
    await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText(root);
    await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeVisible();
    expect(browsed).toEqual([missing, root]);
  });
}

test("a failed drive root does not offer a return to the same folder", async ({ page }) => {
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: ["C:\\"] }));
  await page.route("**/api/system/folders/browse", (route) =>
    route.fulfill({ status: 404, json: { error: "Folder not found." } }),
  );
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Change primary folder" })
    .getByLabel("Location")
    .fill("c:/");
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  await expect(dialog.getByText("Folder not found.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Open starting folder" })).toBeDisabled();
});

test("a failed child browse can return to the previously opened folder", async ({ page }) => {
  const root = "D:\\Generated";
  const child = `${root}\\Albums`;
  const browsed: { path: string; expected_identity: string | null }[] = [];
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: ["D:\\"] }));
  await page.route("**/api/system/folders/browse", async (route) => {
    const body = route.request().postDataJSON();
    browsed.push({ path: body.path, expected_identity: body.expected_identity });
    if (body.path === child) {
      await route.fulfill({ status: 409, json: { error: "The folder changed." } });
    } else {
      expect(body.path).toBe(root);
      await route.fulfill({
        json: {
          path: root,
          identity: "root-id",
          parent_path: "D:\\",
          entries: [
            { name: "Albums", path: child, identity: "album-id", unavailable_reason: null },
          ],
          next_cursor: null,
        },
      });
    }
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Change primary folder" })
    .getByLabel("Location")
    .fill(root);
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  await dialog.getByRole("treeitem", { name: "Albums", exact: true }).click();
  await expect(dialog.getByText("The folder changed.", { exact: true })).toBeVisible();
  await expect(dialog.getByRole("treeitem")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Return to previous folder", exact: true }).click();
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText(root);
  await expect(dialog.getByRole("treeitem", { name: "Albums", exact: true })).toBeVisible();
  expect(browsed).toEqual([
    { path: root, expected_identity: null },
    { path: child, expected_identity: "album-id" },
    { path: root, expected_identity: null },
  ]);
});

test("a blank path opens the first drive and the selector switches drives", async ({ page }) => {
  const browsed: string[] = [];
  const closed: string[] = [];
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  await page.route("**/api/system/folders/roots", (route) =>
    route.fulfill({ json: ["C:\\", "D:\\"] }),
  );
  await page.route("**/api/system/folders/close", async (route) => {
    closed.push(route.request().postDataJSON().cursor);
    await route.fulfill({ status: 204 });
  });
  await page.route("**/api/system/folders/browse", async (route) => {
    const { path } = route.request().postDataJSON();
    browsed.push(path);
    await route.fulfill({
      json: {
        path,
        identity: `${path}-id`,
        parent_path: null,
        entries: [],
        next_cursor: path === "C:\\" ? "c-cursor" : null,
      },
    });
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page.getByRole("dialog", { name: "Change primary folder" }).getByLabel("Location").clear();
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  const drive = dialog.getByRole("combobox", { name: "Drive", exact: true });
  await expect(drive).toHaveValue("C:\\");
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText("C:\\");
  await expect(dialog.getByRole("button", { name: "Parent folder", exact: true })).toBeDisabled();
  await drive.selectOption("D:\\");
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText("D:\\");
  await expect(drive).toHaveValue("D:\\");
  await drive.selectOption("C:\\");
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText("C:\\");
  await expect(drive).toBeEnabled();
  expect(browsed).toEqual(["C:\\", "D:\\", "C:\\"]);
  expect(closed).toEqual(["c-cursor"]);
});

test("a blank path on a Linux host opens the root without a drive selector", async ({ page }) => {
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: ["/"] }));
  await page.route("**/api/system/folders/browse", async (route) => {
    const { path } = route.request().postDataJSON();
    expect(path).toBe("/");
    await route.fulfill({
      json: { path, identity: "root-id", parent_path: null, entries: [], next_cursor: null },
    });
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page.getByRole("dialog", { name: "Change primary folder" }).getByLabel("Location").clear();
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText("/");
  await expect(dialog.getByRole("button", { name: "Select", exact: true })).toBeVisible();
  await expect(dialog.getByRole("combobox", { name: "Drive", exact: true })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Parent folder", exact: true })).toBeDisabled();
});

test("a current drive not in the local drive list remains selected", async ({ page }) => {
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({ json: { available: true, reason: null, pending_change_id: null } }),
  );
  await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: ["C:\\"] }));
  await page.route("**/api/system/folders/browse", async (route) => {
    const { path } = route.request().postDataJSON();
    await route.fulfill({
      json: { path, identity: "root-id", parent_path: null, entries: [], next_cursor: null },
    });
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  await page
    .getByRole("dialog", { name: "Change primary folder" })
    .getByLabel("Location")
    .fill("z:\\Music");
  await page.getByRole("button", { name: "Browse…", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a folder" });
  const drive = dialog.getByRole("combobox", { name: "Drive", exact: true });
  await expect(drive).toHaveValue("Z:\\");
  await expect(drive.locator("option:checked")).toHaveText("Z:");
});

for (const [root, separator, drive] of [
  ["\\\\generated-server\\Music", "\\", "D:\\"],
  ["/mnt/generated-music", "/", "/"],
] as const) {
  test(`open and retry a host path entered in the parent dialog: ${root}`, async ({ page }) => {
    const child = `${root}${separator}Albums`;
    const requests: { path: string; expected_identity: string | null }[] = [];
    let inspections = 0;
    await page.route("**/api/library/primary/**", async (route) => {
      if (route.request().url().endsWith("/control")) {
        await route.fulfill({ json: { available: true, reason: null, pending_change_id: null } });
      } else {
        inspections++;
        await route.fulfill({ status: 409, json: { error: "Separate inspection required." } });
      }
    });
    await page.route("**/api/system/folders/roots", (route) => route.fulfill({ json: [drive] }));
    await page.route("**/api/system/folders/browse", async (route) => {
      const { path, expected_identity } = route.request().postDataJSON();
      requests.push({ path, expected_identity });
      expect(route.request().headers()["x-domus-csrf"]).toBe("1");
      if (requests.length === 1) {
        await route.fulfill({ status: 422, json: { error: "The share is offline." } });
        return;
      }
      const atRoot = path === root;
      await route.fulfill({
        json: {
          path,
          identity: atRoot ? "root-id" : "album-id",
          parent_path: atRoot ? null : root,
          entries: atRoot
            ? [{ name: "Albums", path: child, identity: "album-id", unavailable_reason: null }]
            : [],
          next_cursor: null,
        },
      });
    });
    await page.goto("/#/settings?section=music_roots");
    await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
    const location = page
      .getByRole("dialog", { name: "Change primary folder" })
      .getByLabel("Location");
    await expect(location).toHaveAccessibleDescription(/SMB or NFS/);
    await location.fill(root);
    await page.getByRole("button", { name: "Browse…", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Choose a folder" });
    await expect(dialog.getByText("The share is offline.", { exact: true })).toBeVisible();
    if (drive === "/") {
      await expect(dialog.getByRole("combobox", { name: "Drive", exact: true })).toHaveCount(0);
    } else {
      const driveSelector = dialog.getByRole("combobox", { name: "Drive", exact: true });
      await expect(driveSelector).toHaveValue("");
      await expect(driveSelector.locator("option:checked")).toHaveText("Network share");
    }
    await expect(dialog.locator(".inset-subcard .library-folder-path")).toHaveText(root);
    await expect(dialog.getByRole("button", { name: "Select", exact: true })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Refresh folder", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Parent folder", exact: true })).toBeDisabled();
    await dialog.getByRole("treeitem", { name: "Albums", exact: true }).click();
    await expect(dialog.getByRole("button", { name: "Parent folder", exact: true })).toBeEnabled();
    await dialog.getByRole("button", { name: "Select", exact: true }).click();
    await expect(
      page.getByRole("dialog", { name: "Change primary folder" }).getByLabel("Location"),
    ).toHaveValue(child);
    expect(requests).toEqual([
      { path: root, expected_identity: null },
      { path: root, expected_identity: null },
      { path: child, expected_identity: "album-id" },
      { path: child, expected_identity: "album-id" },
    ]);
    expect(inspections).toBe(0);
  });
}
