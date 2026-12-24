import { expect, test, type Page } from "@playwright/test";
import type { BackupLibrariesDraft as Draft } from "../src/generated/BackupLibrariesDraft";
import type { SaveBackupLibraries } from "../src/generated/SaveBackupLibraries";
import type { LibraryChangeScan } from "../src/generated/LibraryChangeScan";
import type { Location } from "../src/generated/Location";
import type { RelationshipConfirmation } from "../src/generated/RelationshipConfirmation";

async function fixture(page: Page) {
  const reset = await page.request.post("/__fixture/reset", {
    headers: { Origin: "http://127.0.0.1:4174", "x-domus-csrf": "1" },
    data: {},
  });
  expect(reset.ok(), await reset.text()).toBe(true);
  const original: Location[] = await (
    await page.request.get("/api/locations?after=0&limit=100")
  ).json();
  for (const location of original) {
    location.display_path =
      location.kind === "main" ? "D:\\Generated-primary" : `E:\\Generated-backup-${location.id}`;
  }
  const state = {
    saves: [] as SaveBackupLibraries[],
    inspections: [] as Draft[],
    saved: undefined as Draft | undefined,
    phase: "approved",
    pending: false,
    runtimeReady: false,
    historical: false,
    failStatus: false,
    loseResponse: false,
    rejectRemoval: false,
    separation: [] as RelationshipConfirmation[],
    scans: [] as LibraryChangeScan[],
    locationScan: undefined as LibraryChangeScan | undefined,
    coverage: "unknown",
    locationError: null as string | null,
    failNotifications: false,
    notificationUpdates: undefined as { id: number; completed_at: number }[] | undefined,
  };
  const backup: Location = {
    id: 9001,
    display_path: "D:\\Existing-backup",
    root: "storage-root:generated-backup",
    kind: "backup",
    coverage: "unknown",
    scan_only: false,
    last_error: null,
    observed_at: null,
    native_identity: "fixture",
  };
  const result = () =>
    state.saved
      ? {
          id: 77,
          state: state.phase,
          paths: state.saved.additions,
          draft: state.saved,
          scans: state.scans,
          configuration_revision: state.phase === "active" ? "active" : null,
          last_error:
            state.phase === "failed" ? "The folder changed. Update the folder again." : null,
          waiting_reason: state.phase === "approved" ? "Waiting for unfinished jobs." : null,
          runtime_ready: state.runtimeReady,
          historical: state.historical,
          review_token: "review",
          request_id: state.saves.at(-1)?.request_id ?? "reopened",
        }
      : null;
  await page.route("**/api/locations?*", (route) =>
    route.fulfill({
      json:
        state.phase === "active" && state.saved
          ? [
              ...original.map((location) => ({
                ...location,
                ...(location.kind === "main" && state.saved?.primary_path
                  ? { display_path: state.saved.primary_path }
                  : {}),
              })),
              ...(state.saved.backup_ids.includes(9001)
                ? [
                    {
                      ...backup,
                      automatic_scan:
                        state.locationScan ??
                        state.scans.find((scan) => scan.location_id === backup.id),
                      coverage: state.coverage,
                      last_error: state.locationError,
                    },
                  ]
                : []),
              ...state.saved.additions.map((path, index) => ({
                ...backup,
                id: 9002 + index,
                display_path: path,
              })),
            ]
          : [
              ...original,
              {
                ...backup,
                automatic_scan:
                  state.locationScan ?? state.scans.find((scan) => scan.location_id === backup.id),
                coverage: state.coverage,
                last_error: state.locationError,
              },
            ],
    }),
  );
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: state.pending ? 77 : null,
        pending_backup: state.pending,
        pending_backup_set: state.pending,
      },
    }),
  );
  await page.route("**/api/library/primary/changes/77/cancel", (route) => {
    state.pending = false;
    state.phase = "failed";
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/library/backups/**", async (route) => {
    const request = route.request();
    expect(request.headers()["x-domus-csrf"]).toBe(request.method() === "POST" ? "1" : undefined);
    if (request.url().includes("/notifications?")) {
      if (state.failNotifications)
        return route.fulfill({ status: 503, json: { error: "Updates are unavailable." } });
      const after = Number(new URL(request.url()).searchParams.get("after"));
      const updates =
        state.notificationUpdates ??
        (state.saved && state.phase === "active" && state.runtimeReady
          ? [{ id: 77, completed_at: 1700000000 }]
          : []);
      return route.fulfill({
        json: updates.filter((update) => !after || update.id < after).slice(0, 20),
      });
    } else if (request.url().endsWith("/inspect")) {
      const draft: Draft = request.postDataJSON();
      state.inspections.push(draft);
      if (draft.additions.includes("bad")) {
        await route.fulfill({
          status: 400,
          json: { error: "The folder is not available. Choose another location." },
        });
      } else if (new Set(draft.additions).size !== draft.additions.length) {
        await route.fulfill({ status: 400, json: { error: "Duplicate backup folder." } });
      } else if (state.rejectRemoval && !draft.backup_ids.includes(9001)) {
        await route.fulfill({
          status: 409,
          json: { error: "The folder selection changed. Try again." },
        });
      } else {
        await route.fulfill({
          json: {
            draft,
            review_token: "review",
            confirmations: state.separation,
            scan_only_paths: draft.additions.filter((path) => path.startsWith("\\\\")),
          },
        });
      }
    } else if (request.method() === "POST") {
      const body = request.postDataJSON();
      state.saves.push(body);
      state.saved = body.draft;
      state.pending = true;
      if (state.loseResponse) await route.abort("failed");
      else await route.fulfill({ json: 77 });
    } else if (state.failStatus) {
      await route.fulfill({ status: 503, json: { error: "Folder status is unavailable." } });
    } else {
      await route.fulfill({ json: result() });
    }
  });
  return state;
}

async function add(page: Page, path: string) {
  await page.getByRole("button", { name: "Add backup", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Add backup folder", exact: true });
  await dialog.getByLabel("Location", { exact: true }).fill(path);
  await dialog.getByRole("button", { name: "Add", exact: true }).click();
  return dialog;
}

test("network paths can be entered directly in the location dialog", async ({ page }) => {
  const state = await fixture(page);
  await page.goto("/#/settings?section=music_roots");
  for (const path of ["\\\\generated-host\\Music", "/mnt/generated-music"]) {
    await expect(await add(page, path)).toHaveCount(0);
    expect(state.inspections.at(-1)?.additions).toContain(path);
  }
});

test("the first primary and backup can be selected before the first Save", async ({ page }) => {
  const state = await fixture(page);
  await page.route("**/api/locations?*", (route) => route.fulfill({ json: [] }));
  await page.goto("/#/settings?section=music_roots");
  await expect(page.getByText("Save waits for unfinished work", { exact: false })).toHaveCount(0);
  await expect(
    page.getByText("Primary library and Soulseek account changes restart", { exact: false }),
  ).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change primary folder" });
  await dialog.getByLabel("Location").fill("D:\\First-primary");
  await dialog.getByRole("button", { name: "Update", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeEnabled();
  await expect(await add(page, "E:\\First-backup")).toHaveCount(0);
  expect(state.saves).toHaveLength(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(1);
  expect(state.saved?.primary_path).toBe("D:\\First-primary");
  expect(state.saved?.backup_ids).toEqual([]);
  expect(state.saved?.additions).toEqual(["E:\\First-backup"]);
});

test("primary and backup changes share one validated draft and one Save", async ({ page }) => {
  const state = await fixture(page);
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  const primaryDialog = page.getByRole("dialog", { name: "Change primary folder" });
  await primaryDialog.getByLabel("Location").fill("D:\\New-primary");
  await primaryDialog.getByRole("button", { name: "Update", exact: true }).click();
  await expect(primaryDialog).toHaveCount(0);
  const footer = page.getByRole("group", { name: "Settings save actions" });
  await expect(footer.getByText("Save waits for unfinished work", { exact: false })).toBeVisible();
  await expect(
    footer.getByRole("button", { name: "Save", exact: true }),
  ).toHaveAccessibleDescription(/restarts the API and worker together/);
  await expect(
    page.getByRole("button", { name: "Edit primary folder", exact: true }),
  ).toBeFocused();
  for (const path of ["D:\\Generated-backup", "\\\\generated-host\\Music"]) {
    const dialog = await add(page, path);
    await expect(dialog).toHaveCount(0);
  }
  expect(state.saves).toHaveLength(0);
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await expect(backups.getByTitle("Pending removal", { exact: true })).toBeVisible();
  const undo = backups.getByRole("button", { name: "Undo removal of D:\\Existing-backup" });
  const edit = page.getByRole("button", { name: "Edit primary folder", exact: true });
  await expect(undo).toHaveAttribute("title", "Undo removal of D:\\Existing-backup");
  await expect(undo).toHaveClass((await edit.getAttribute("class")) ?? "");
  await expect(undo).toHaveText("");
  await expect(undo.locator("svg")).toBeVisible();
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await undo.scrollIntoViewIfNeeded();
    await expect(undo).toBeInViewport({ ratio: 1 });
    const undoSize = (await undo.boundingBox())!;
    const editSize = (await edit.boundingBox())!;
    expect(undoSize.width).toBe(editSize.width);
    expect(undoSize.height).toBe(editSize.height);
    await page.screenshot({ path: test.info().outputPath(`backup-undo-${width}.png`) });
  }
  const removalBox = (await backups.getByTitle("Pending removal", { exact: true }).boundingBox())!;
  const undoBox = (await undo.boundingBox())!;
  expect(undoBox.x).toBeGreaterThanOrEqual(removalBox.x + removalBox.width);
  await expect(undo).toBeInViewport({ ratio: 1 });
  await undo.click();
  await expect(backups.getByTitle("Pending removal", { exact: true })).toHaveCount(0);
  await backups.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(1);
  expect(state.saved?.primary_path).toBe("D:\\New-primary");
  expect(state.saved?.additions).toEqual(["D:\\Generated-backup", "\\\\generated-host\\Music"]);
  expect(state.saved?.backup_ids).not.toContain(9001);
  expect(state.inspections.every((draft) => draft.primary_path === "D:\\New-primary")).toBe(true);
  await expect(save).toBeDisabled();
  await expect(page.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: /Restart and apply/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("D:\\New-primary", { exact: true })).toBeVisible();
  await expect(backups.getByText("D:\\Generated-backup", { exact: true })).toBeVisible();
  await expect(backups.getByTitle("Pending removal", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await page.clock.install();
  await page.clock.fastForward(130_000);
  await expect(save).toBeDisabled();
  state.failStatus = true;
  await page.clock.runFor(2500);
  await expect(page.getByText("Folder status is unavailable.", { exact: true })).toBeVisible();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toHaveCount(0);
  state.failStatus = false;
  state.phase = "active";
  state.pending = false;
  await page.clock.runFor(2500);
  await expect(page.getByText("Activation not confirmed", { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Edit primary folder", exact: true }),
  ).toBeDisabled();
  state.runtimeReady = true;
  state.scans = [{ location_id: 9002, state: "failed", last_error: "The folder is offline." }];
  await page.clock.runFor(3000);
  await expect(page.getByText("Library folders updated", { exact: true })).toHaveCount(0);
  await expect(backups.getByTitle("Scan needs attention", { exact: true })).toBeVisible();
  await expect(backups.getByText("The folder is offline.", { exact: true })).toHaveCount(0);
  await expect(footer.getByText("Save waits for unfinished work", { exact: false })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "View Library scans" })).toHaveCount(0);
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: /Open notifications/ }).click();
  const notifications = page.getByRole("complementary", { name: "Notifications" });
  await expect(notifications.getByText("Library folders updated", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /Open notifications/ }).click();
  await expect(notifications.getByText("Library folders updated", { exact: true })).toBeVisible();
  state.failNotifications = true;
  await page.clock.runFor(16000);
  await expect(notifications.getByText("Updates are unavailable.", { exact: true })).toBeVisible();
  await expect(notifications.getByText("Library folders updated", { exact: true })).toHaveCount(0);
});

test("folder notifications page through retained updates", async ({ page }) => {
  const state = await fixture(page);
  state.notificationUpdates = Array.from({ length: 21 }, (_, index) => ({
    id: 21 - index,
    completed_at: 1700000000 + index,
  }));
  await page.goto("/");
  await page.getByRole("button", { name: /Open notifications/ }).click();
  const notifications = page.getByRole("complementary", { name: "Notifications" });
  const entries = notifications.getByText("Library folders updated", { exact: true });
  await expect(entries).toHaveCount(20);
  await notifications.getByRole("button", { name: "Next page" }).click();
  await expect(entries).toHaveCount(1);
  await expect(notifications.getByRole("button", { name: "Next page" })).toBeDisabled();
  await notifications.getByRole("button", { name: "Previous page" }).click();
  await expect(entries).toHaveCount(20);
});

test("reopening Settings after an unrelated configuration change keeps folders editable", async ({
  page,
}) => {
  const state = await fixture(page);
  state.phase = "active";
  state.historical = true;
  state.saved = {
    expected_revision: "old",
    primary_path: "D:\\Previously-selected-primary",
    backup_ids: [2, 9001],
    additions: ["D:\\Previously-added-backup"],
  };
  await page.goto("/#/settings?section=music_roots");
  await expect(
    page.getByRole("button", { name: "Edit primary folder", exact: true }),
  ).toBeEnabled();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeEnabled();
  await expect(page.getByText("Activation not confirmed", { exact: true })).toHaveCount(0);
  await expect(page.getByTitle("Saved, not yet active", { exact: true })).toHaveCount(0);
  await expect(page.getByTitle("Pending removal", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Library folders updated", { exact: true })).toHaveCount(0);
  await expect(await add(page, "D:\\Next-backup")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
  expect(state.inspections.at(-1)?.primary_path).toBeUndefined();
  expect(state.inspections.at(-1)?.backup_ids).toEqual([2, 9001, 9002]);
  expect(state.inspections.at(-1)?.additions).toEqual(["D:\\Next-backup"]);
});

test("invalid dialog paths stay open and failed removals do not change the draft", async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto("/#/settings?section=music_roots");
  const dialog = await add(page, "bad");
  await expect(
    dialog.getByText("The folder is not available. Choose another location."),
  ).toBeVisible();
  await expect(dialog.getByLabel("Location")).toHaveValue("bad");
  await dialog.getByLabel("Location").fill("D:\\New-backup");
  await dialog.getByLabel("Location").press("Enter");
  await expect(dialog).toHaveCount(0);
  const duplicate = await add(page, "D:\\New-backup");
  await expect(duplicate.getByText("Duplicate backup folder.", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(duplicate).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeFocused();
  state.rejectRemoval = true;
  await page.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await expect(page.getByText("The folder selection changed. Try again.")).toBeVisible();
  await expect(page.getByTitle("Pending removal", { exact: true })).toHaveCount(0);
  expect(state.saves).toHaveLength(0);
});

test("reverting the primary and removing unsaved backups returns to the saved selection", async ({
  page,
}) => {
  const state = await fixture(page);
  await page.goto("/#/settings?section=music_roots");
  const primary = page.getByRole("region", { name: "Primary library", exact: true });
  const initialPath = await primary.locator(".library-folder-path").first().innerText();
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  for (const path of ["D:\\Other-primary", initialPath]) {
    await primary.getByRole("button", { name: "Edit primary folder", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change primary folder" });
    await dialog.getByLabel("Location").fill(path);
    await dialog.getByRole("button", { name: "Update", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(state.inspections.at(-1)?.primary_path).toBeUndefined();
  await page.getByRole("button", { name: "Remove D:\\New-backup", exact: true }).click();
  await expect(page.getByTitle("Pending addition", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(state.saves).toHaveLength(0);
});

test("Close dismisses each settings section when no changes were made", async ({ page }) => {
  await fixture(page);
  for (const section of [
    "general",
    "music_roots",
    "music_output",
    "music_acquisition",
    "music_artist_photos",
  ]) {
    await page.goto(`/#/settings?section=${section}`);
    const dialog = page.getByRole("dialog", { name: "System Settings" });
    const close = dialog
      .getByRole("group", { name: "Settings save actions" })
      .getByRole("button", { name: "Close", exact: true });
    await expect(close).toBeEnabled();
    await close.click();
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/#\/$/);
  }
});

test("Close dismisses settings and discards unsaved folder changes", async ({ page }) => {
  const state = await fixture(page);
  state.separation = [
    {
      left: { root_id: "backup", binding_revision: 1, path: "D:\\New-backup" },
      right: { root_id: "primary", binding_revision: 1, path: "D:\\Generated-primary" },
      reason: "These folders use different storage mappings.",
    },
  ];
  await page.goto("/#/settings?section=music_roots");
  const primary = page.getByRole("region", { name: "Primary library", exact: true });
  const savedPrimary = await primary.locator(".library-primary-path > p").innerText();
  const close = page.getByRole("button", { name: "Close", exact: true });
  await expect(close).toBeEnabled();
  await primary.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change primary folder" });
  await dialog.getByLabel("Location").fill("D:\\New-primary");
  await dialog.getByRole("button", { name: "Update", exact: true }).click();
  await expect(dialog).toHaveCount(0);
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  await page.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await expect(page.getByTitle("Pending removal", { exact: true })).toBeVisible();
  const confirm = page.getByRole("checkbox");
  await confirm.check();
  state.rejectRemoval = true;
  await page.getByRole("button", { name: "Remove D:\\New-backup", exact: true }).click();
  await expect(
    page.getByText("The folder selection changed. Try again.", { exact: true }),
  ).toBeVisible();
  await confirm.check();
  const inspections = state.inspections.length;
  await close.click();
  await expect(page.getByRole("dialog", { name: "System Settings" })).toHaveCount(0);
  expect(state.saves).toHaveLength(0);
  await page.goto("/#/settings?section=music_roots");
  await expect(primary.locator(".library-primary-path > p")).toHaveText(savedPrimary);
  await expect(primary.getByText("Active", { exact: true })).toHaveClass(/badge/);
  await expect(page.getByText("D:\\New-backup", { exact: true })).toHaveCount(0);
  await expect(page.getByTitle("Pending removal", { exact: true })).toHaveCount(0);
  await expect(
    page.getByText("The folder selection changed. Try again.", { exact: true }),
  ).toHaveCount(0);
  await expect(confirm).toHaveCount(0);
  await expect(page.getByText("Save waits for unfinished work", { exact: false })).toHaveCount(0);
  await expect(close).toBeEnabled();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(state.inspections).toHaveLength(inspections);
  expect(state.saves).toHaveLength(0);
  state.rejectRemoval = false;
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  await expect(confirm).not.toBeChecked();
});

test("separation confirmation belongs to the whole draft and resets after edits", async ({
  page,
}) => {
  const state = await fixture(page);
  state.separation = [
    {
      left: { root_id: "backup", binding_revision: 1, path: "D:\\New-backup" },
      right: { root_id: "other", binding_revision: 3, path: "\\\\generated-host\\Other-library" },
      reason:
        "These folders use different storage mappings. Domus cannot check whether those mappings expose the same files.",
    },
  ];
  await page.goto("/#/settings?section=music_roots");
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  const confirm = page.getByRole("checkbox", {
    name: "I confirm that each listed pair is separate and does not expose the same files.",
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await expect(page.getByText(state.separation[0]!.reason, { exact: true })).toBeVisible();
  await expect(page.getByRole("checkbox")).toHaveCount(1);
  await confirm.check();
  await expect(save).toBeEnabled();
  await expect(await add(page, "D:\\Other-backup")).toHaveCount(0);
  await expect(confirm).not.toBeChecked();
  await expect(save).toBeDisabled();
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(page.getByRole("region", { name: "Backup libraries", exact: true })).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath(`folders-${width}.png`) });
  }
  await page.getByRole("button", { name: "Edit primary folder", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change primary folder" });
  await expect(dialog.getByLabel("Location")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Browse…" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Update", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Cancel", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByLabel("Location")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Edit primary folder", exact: true }),
  ).toBeFocused();
});

test("unknown Save retries keep the exact request ID and reviewed draft", async ({ page }) => {
  const state = await fixture(page);
  state.loseResponse = true;
  await page.goto("/#/settings?section=music_roots");
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  // Keep the result unknown until the user retries the same immutable submission.
  await page.route("**/api/library/backups/changes", (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: null });
    return route.fallback();
  });
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: null,
        pending_backup: false,
        pending_backup_set: false,
      },
    }),
  );
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Save is not confirmed.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Close", exact: true })).toBeEnabled();
  state.loseResponse = false;
  await page.getByRole("button", { name: "Retry Save", exact: true }).click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(2);
  expect(state.saves[0]).toEqual(state.saves[1]);
});

test("folder controls and both dialog layouts fit the supported widths", async ({ page }) => {
  await fixture(page);
  await page.goto("/#/settings?section=music_roots");
  await expect(
    await add(page, `D:\\Generated-backup\\${"Long folder name ".repeat(8)}`),
  ).toHaveCount(0);
  const primary = page.getByRole("region", { name: "Primary library", exact: true });
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    const sectionHeader = page
      .getByRole("heading", { name: "Libraries", exact: true })
      .locator("..");
    const primaryHeader = primary.locator(".subcard-header");
    const backupHeader = backups.locator(".subcard-header");
    expect((await backupHeader.boundingBox())!.height).toBeCloseTo(
      (await primaryHeader.boundingBox())!.height,
    );
    expect((await backupHeader.boundingBox())!.height).toBeLessThan(
      (await sectionHeader.boundingBox())!.height,
    );
    const edit = primary.getByRole("button", { name: "Edit primary folder", exact: true });
    await edit.scrollIntoViewIfNeeded();
    await expect(edit).toHaveAttribute("title", "Edit primary folder");
    const active = primary.getByText("Active", { exact: true });
    await expect(active).toHaveClass(/badge/);
    const activeBox = (await active.boundingBox())!;
    const editBox = (await edit.boundingBox())!;
    expect(activeBox.x + activeBox.width).toBeLessThan(editBox.x);
    expect(
      Math.abs(activeBox.y + activeBox.height / 2 - editBox.y - editBox.height / 2),
    ).toBeLessThan(2);
    expect(Math.abs(editBox.width - editBox.height)).toBeLessThan(1);
    const table = backups.getByRole("table", { name: "Backup folders" });
    for (const row of await table.locator("tbody tr").all()) {
      const cells = row.getByRole("cell");
      for (const index of [1, 2]) {
        await expect(cells.nth(index)).toHaveCSS("text-align", "right");
      }
      const action = row.getByRole("button");
      await action.scrollIntoViewIfNeeded();
      await expect(action).toBeInViewport({ ratio: 1 });
      const cellBox = (await cells.nth(2).boundingBox())!;
      const actionBox = (await action.boundingBox())!;
      const backupActive = cells.nth(1).getByText("Active", { exact: true });
      if (await backupActive.count()) {
        await expect(backupActive).toHaveClass((await active.getAttribute("class"))!);
        const badgeBox = (await backupActive.boundingBox())!;
        expect(Math.abs(actionBox.x - badgeBox.x - badgeBox.width - 12)).toBeLessThan(2);
        expect(
          Math.abs(badgeBox.y + badgeBox.height / 2 - actionBox.y - actionBox.height / 2),
        ).toBeLessThan(2);
      }
      expect(Math.abs(cellBox.x + cellBox.width - 12 - actionBox.x - actionBox.width)).toBeLessThan(
        2,
      );
    }
    const addBackup = backups.getByRole("button", { name: "Add backup", exact: true });
    await expect(
      backupHeader.getByRole("button", { name: "Add backup", exact: true }),
    ).toBeVisible();
    await expect(addBackup).toHaveAttribute("title", "Add backup");
    await expect(addBackup.locator("svg")).toBeVisible();
    await expect(addBackup).toHaveText("");
    const headerBox = (await backupHeader.boundingBox())!;
    const addBox = (await addBackup.boundingBox())!;
    expect(addBox.height).toBe(28);
    expect(addBox.width).toBe(28);
    expect(Math.abs(headerBox.x + headerBox.width - 12 - addBox.x - addBox.width)).toBeLessThan(2);
    expect(
      Math.abs(headerBox.y + headerBox.height / 2 - addBox.y - addBox.height / 2),
    ).toBeLessThan(2);
    await page.screenshot({ path: test.info().outputPath(`folder-layout-${width}.png`) });
    const footer = page.getByRole("group", { name: "Settings save actions" });
    for (const label of ["Close", "Save"]) {
      const action = footer.getByRole("button", { name: label, exact: true });
      await expect(action).toBeInViewport({ ratio: 1 });
      await expect(action).toHaveAttribute("data-width", "medium");
      await expect(action.locator(".button-icon svg")).toBeVisible();
    }
    if (width >= 768) {
      const closeBox = (await footer
        .getByRole("button", { name: "Close", exact: true })
        .boundingBox())!;
      const saveBox = (await footer
        .getByRole("button", { name: "Save", exact: true })
        .boundingBox())!;
      expect(Math.abs(closeBox.y - saveBox.y)).toBeLessThan(2);
      expect(closeBox.width).toBeCloseTo(saveBox.width);
    }
    for (const isPrimary of [true, false]) {
      const opener = isPrimary
        ? primary.getByRole("button", { name: "Edit primary folder", exact: true })
        : addBackup;
      await opener.click();
      const dialog = page.getByRole("dialog", {
        name: isPrimary ? "Change primary folder" : "Add backup folder",
        exact: true,
      });
      const input = dialog.getByLabel("Location", { exact: true });
      const browse = dialog.getByRole("button", { name: "Browse…" });
      const cancel = dialog.getByRole("button", { name: "Cancel", exact: true });
      const submit = dialog.getByRole("button", {
        name: isPrimary ? "Update" : "Add",
        exact: true,
      });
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
      await expect(cancel).toHaveAttribute("data-width", "medium");
      await expect(submit).toHaveAttribute("data-width", "medium");
      await expect(cancel.locator(".button-icon svg")).toBeVisible();
      await expect(submit.locator(".button-icon svg")).toBeVisible();
      expect((await cancel.boundingBox())!.width).toBeCloseTo((await submit.boundingBox())!.width);
      await expect(input).toBeFocused();
      await expect(input).toHaveAccessibleDescription(/For SMB or NFS, enter a host path such as/);
      await expect(dialog).toHaveAccessibleDescription(
        /Enter a folder path on the application host/,
      );
      await expect(dialog.getByRole("heading")).toHaveCSS(
        "font-family",
        await input.evaluate((element) => getComputedStyle(element).fontFamily),
      );
      await expect(dialog.getByRole("button", { name: "Close", exact: true })).toHaveCount(0);
      for (const control of [input, browse, cancel, submit]) {
        await expect(control).toBeInViewport({ ratio: 1 });
        const bounds = (await control.boundingBox())!;
        const dialogBounds = (await dialog.boundingBox())!;
        expect(bounds.x).toBeGreaterThanOrEqual(dialogBounds.x);
        expect(bounds.x + bounds.width).toBeLessThanOrEqual(dialogBounds.x + dialogBounds.width);
      }
      const instructionBox = (await dialog.locator(".dialog-heading p").boundingBox())!;
      const inputBox = (await input.boundingBox())!;
      const noteBox = (await dialog.locator(".text-field-note").boundingBox())!;
      const browseBox = (await browse.boundingBox())!;
      const contentBox = (await dialog.locator(".dialog-content").boundingBox())!;
      const footerBox = (await dialog.locator(".dialog-footer").boundingBox())!;
      expect(Math.abs(contentBox.y + contentBox.height - footerBox.y)).toBeLessThan(2);
      expect(instructionBox.y + instructionBox.height).toBeLessThan(inputBox.y);
      expect(Math.abs(inputBox.y - browseBox.y)).toBeLessThan(2);
      expect(browseBox.x).toBeGreaterThan(inputBox.x);
      expect(noteBox.x).toBeCloseTo(inputBox.x);
      expect(noteBox.width).toBeCloseTo(inputBox.width);
      expect(noteBox.y).toBeGreaterThanOrEqual(inputBox.y + inputBox.height);
      await expect(cancel.locator("..")).toHaveClass("dialog-footer");
      await page.screenshot({
        path: test.info().outputPath(`${isPrimary ? "primary" : "backup"}-dialog-${width}.png`),
      });
      await input.fill("D:\\Cancelled-selection");
      await cancel.click();
      await expect(dialog).toHaveCount(0);
      await expect(opener).toBeFocused();
      await expect(page.getByText("D:\\Cancelled-selection", { exact: true })).toHaveCount(0);
    }
  }
});

test("a lost Save response can recover without another submission", async ({ page }) => {
  const state = await fixture(page);
  state.loseResponse = true;
  await page.goto("/#/settings?section=music_roots");
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Check saved change", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Check saved change", exact: true }).click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(1);
});

test("all folder pills share one line while long library paths wrap", async ({ page }) => {
  await fixture(page);
  const locations: Location[] = ["main", "backup"].map((kind, index) => ({
    id: index + 1,
    kind,
    root: `storage-root:generated-${kind}`,
    display_path: `\\\\generated-host\\Music\\${"Long folder name ".repeat(8)}\\${kind}`,
    coverage: "incomplete",
    scan_only: true,
    native_identity: null,
    last_error: "Some folders could not be read.",
    observed_at: null,
  }));
  await page.route("**/api/locations?*", (route) => route.fulfill({ json: locations }));
  await page.goto("/#/settings?section=music_roots");
  const primary = page.getByRole("region", { name: "Primary library", exact: true });
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    for (const region of [primary, backups]) {
      const pills = region.locator(".library-folder-status-pills");
      await expect(pills.locator(".badge")).toHaveCount(4);
      const group = (await pills.boundingBox())!;
      for (const label of ["Setup required", "Scan only", "Scan needs attention"]) {
        const pill = pills.getByTitle(label, { exact: true });
        await expect(pill.locator("svg")).toBeVisible();
        await expect(pill.locator(".visually-hidden")).toHaveText(label);
      }
      for (const pill of await pills.locator(".badge").all()) {
        const box = (await pill.boundingBox())!;
        expect(Math.abs(box.y + box.height / 2 - group.y - group.height / 2)).toBeLessThan(1);
        expect(box.x).toBeGreaterThanOrEqual(group.x);
        expect(box.x + box.width).toBeLessThanOrEqual(group.x + group.width);
      }
      const path = region.locator(".library-folder-path").first();
      const pathBox = (await path.boundingBox())!;
      const lineHeight = await path.evaluate((element) =>
        Number.parseFloat(getComputedStyle(element).lineHeight),
      );
      expect(pathBox.height).toBeGreaterThan(lineHeight);
      expect(pathBox.width).toBeGreaterThan(0);
      expect(pathBox.x + pathBox.width).toBeLessThanOrEqual(group.x);
      const action = region.getByRole("button", {
        name: region === primary ? "Edit primary folder" : /^Remove /,
        exact: region === primary,
      });
      await action.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await expect(action).toBeInViewport({ ratio: 1 });
    }
    const pane = page.getByRole("region", { name: "Settings content", exact: true });
    expect(await pane.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.screenshot({ path: test.info().outputPath(`folder-pills-${width}.png`) });
  }
});

test("pending scans and incomplete coverage remain distinct from full completion", async ({
  page,
}) => {
  const state = await fixture(page);
  state.phase = "active";
  state.runtimeReady = true;
  state.saved = { expected_revision: "old", backup_ids: [9001], additions: [] };
  state.scans = [{ location_id: 9001, state: "pending", last_error: "Waiting for a worker." }];
  await page.goto("/#/library-scans");
  await expect(page.getByText("Automatic scan: Pending", { exact: true })).toBeVisible();
  await expect(page.getByText("Waiting for a worker.", { exact: true })).toBeVisible();
  await page.clock.install();
  state.scans = [{ location_id: 9001, state: "complete", last_error: null }];
  await page.route("**/api/locations?*", (route) =>
    route.fulfill({
      json: [
        {
          id: 9001,
          root: "backup",
          display_path: "D:\\Existing-backup",
          kind: "backup",
          coverage: "incomplete",
          observed_at: null,
          last_error: "Some folders could not be read.",
          native_identity: "fixture",
          scan_only: false,
        },
      ],
    }),
  );
  await page.clock.runFor(3000);
  await expect(page.getByText("Last scan incomplete", { exact: true })).toBeVisible();
  await expect(page.getByText("Some folders could not be read.", { exact: true })).toBeVisible();
});

test("per-folder scans keep polling after a later folder change", async ({ page }) => {
  const state = await fixture(page);
  state.phase = "active";
  state.runtimeReady = true;
  state.saved = { expected_revision: "old", backup_ids: [9001], additions: [] };
  state.locationScan = { location_id: 9001, state: "pending", last_error: null };
  await page.goto("/#/library-scans");
  await expect(page.getByText("Automatic scan: Pending", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Waiting for a worker or scan submission.", { exact: true }),
  ).toBeVisible();
  await page.clock.install();
  state.locationScan = {
    location_id: 9001,
    state: "interrupted",
    last_error: "The worker stopped.",
  };
  await page.clock.runFor(3000);
  await expect(page.getByText("Automatic scan: Interrupted", { exact: true })).toBeVisible();
  state.locationScan = { location_id: 9001, state: "failed", last_error: "The folder is offline." };
  await page.clock.runFor(3000);
  await expect(page.getByText("Automatic scan: Failed", { exact: true })).toBeVisible();
  await expect(page.getByText("The folder is offline.", { exact: true })).toBeVisible();
  expect(state.scans).toHaveLength(0);
});

test("a completed automatic request keeps its error separate from current coverage", async ({
  page,
}) => {
  const state = await fixture(page);
  state.locationScan = {
    location_id: 9001,
    state: "complete",
    last_error: "The automatic scan stopped.",
  };
  state.coverage = "scanning";
  await page.goto("/#/settings?section=music_roots");
  await expect(page.getByTitle("Scan needs attention", { exact: true })).toBeVisible();
  await expect(page.getByText("The automatic scan stopped.", { exact: true })).toHaveCount(0);
  await page.getByRole("link", { name: "Open Library scans" }).click();
  await expect(page.getByText("Automatic scan: Needs attention", { exact: true })).toBeVisible();
  await expect(page.getByText("The automatic scan stopped.", { exact: true })).toBeVisible();
  await expect(page.getByText("Scan in progress", { exact: true })).toBeVisible();
  await page.clock.install();
  state.coverage = "incomplete";
  state.locationError = "Some folders could not be read.";
  await page.clock.runFor(3000);
  await expect(page.getByText("Last scan incomplete", { exact: true })).toBeVisible();
  await expect(page.getByText("Some folders could not be read.", { exact: true })).toBeVisible();
  await expect(page.getByText("The automatic scan stopped.", { exact: true })).toBeVisible();
});

test("legacy single-folder approvals remain explicit and cancellable", async ({ page }) => {
  await fixture(page);
  let pending = true;
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: pending ? 79 : null,
        pending_backup: true,
        pending_backup_set: false,
      },
    }),
  );
  await page.route("**/api/library/primary/changes/79**", (route) => {
    if (route.request().url().endsWith("/cancel")) pending = false;
    return route.fulfill({
      json: {
        id: 79,
        path: "D:\\Legacy-backup",
        state: pending ? "approved" : "failed",
        location_id: null,
        configuration_revision: null,
        last_error: pending ? null : "Cancelled before activation.",
      },
    });
  });
  await page.goto("/#/settings?section=music_roots");
  await page.getByRole("button", { name: "Check saved change", exact: true }).click();
  await expect(page.getByText("D:\\Legacy-backup", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Restart and apply backup library" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Cancel saved change", exact: true }).click();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeEnabled();
  await expect(page.getByText("Cancelled before activation.", { exact: true })).toBeVisible();
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  await expect(page.getByText("D:\\Legacy-backup", { exact: true })).toHaveCount(0);
});

test("read-only settings disable every folder command", async ({ page }) => {
  await fixture(page);
  await page.route("**/api/system/settings-policy", (route) =>
    route.fulfill({ json: { read_only: true } }),
  );
  await page.goto("/#/settings?section=music_roots");
  await expect(
    page.getByRole("button", { name: "Edit primary folder", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});
