import { expect, test, type Page } from "@playwright/test";
import type { BackupLibrariesDraft as Draft } from "../src/generated/BackupLibrariesDraft";
import type { SaveBackupLibraries } from "../src/generated/SaveBackupLibraries";
import type { LibraryChangeScan } from "../src/generated/LibraryChangeScan";
import type { Location } from "../src/generated/Location";

async function fixture(page: Page) {
  const reset = await page.request.post("/__fixture/reset", {
    headers: { Origin: "http://127.0.0.1:4174", "x-domus-csrf": "1" },
    data: {},
  });
  expect(reset.ok(), await reset.text()).toBe(true);
  const original: Location[] = await (
    await page.request.get("/api/locations?after=0&limit=100")
  ).json();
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
    separation: [] as string[],
    scans: [] as LibraryChangeScan[],
    locationScan: undefined as LibraryChangeScan | undefined,
    coverage: "unknown",
    locationError: null as string | null,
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
                      automatic_scan: state.locationScan,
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
                automatic_scan: state.locationScan,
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
    if (request.url().endsWith("/inspect")) {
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
            confirmation_paths: state.separation,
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

test("the first primary and backup can be selected before the first Save", async ({ page }) => {
  const state = await fixture(page);
  await page.route("**/api/locations?*", (route) => route.fulfill({ json: [] }));
  await page.goto("/#/settings?section=music_roots");
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Change", exact: true }).click();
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
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const primaryDialog = page.getByRole("dialog", { name: "Change primary folder" });
  await primaryDialog.getByLabel("Location").fill("D:\\New-primary");
  await primaryDialog.getByRole("button", { name: "Update", exact: true }).click();
  await expect(primaryDialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeFocused();
  for (const path of ["D:\\Generated-backup", "\\\\generated-host\\Music"]) {
    const dialog = await add(page, path);
    await expect(dialog).toHaveCount(0);
  }
  expect(state.saves).toHaveLength(0);
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await expect(backups.getByText("Pending removal")).toBeVisible();
  await backups.getByRole("button", { name: "Undo removal of D:\\Existing-backup" }).click();
  await expect(backups.getByText("Pending removal")).toHaveCount(0);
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
  await expect(page.getByRole("button", { name: /Restart and apply/ })).toHaveCount(0);
  await page.reload();
  await expect(page.getByText("D:\\New-primary", { exact: true })).toBeVisible();
  await expect(backups.getByText("D:\\Generated-backup", { exact: true })).toBeVisible();
  await expect(backups.getByText("Pending removal")).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeDisabled();
  state.runtimeReady = true;
  state.scans = [{ location_id: 9002, state: "failed", last_error: "The folder is offline." }];
  await page.clock.runFor(3000);
  await expect(page.getByText("Library folders updated", { exact: true })).toBeVisible();
  await expect(backups.getByText("The folder is offline.", { exact: true })).toBeVisible();
  await expect(backups.getByText("Active · Automatic scan failed", { exact: true })).toBeVisible();
  await expect(backups.getByRole("link", { name: "Retry from Library scans" })).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeEnabled();
  await expect(page.getByText("Activation not confirmed", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Saved, not yet active", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Pending removal", { exact: true })).toHaveCount(0);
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
  await expect(page.getByText("Pending removal")).toHaveCount(0);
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
    await primary.getByRole("button", { name: "Change", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Change primary folder" });
    await dialog.getByLabel("Location").fill(path);
    await dialog.getByRole("button", { name: "Update", exact: true }).click();
    await expect(dialog).toHaveCount(0);
  }
  expect(state.inspections.at(-1)?.primary_path).toBeUndefined();
  await page.getByRole("button", { name: "Remove D:\\New-backup", exact: true }).click();
  await expect(page.getByText("Pending addition", { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  expect(state.saves).toHaveLength(0);
});

test("separation confirmation belongs to the whole draft and resets after edits", async ({
  page,
}) => {
  const state = await fixture(page);
  state.separation = ["D:\\New-backup", "\\\\generated-host\\Other-library"];
  await page.goto("/#/settings?section=music_roots");
  await expect(await add(page, "D:\\New-backup")).toHaveCount(0);
  const confirm = page.getByRole("checkbox", {
    name: "I confirm that these folders are separate.",
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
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
  await page.getByRole("button", { name: "Change", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Change primary folder" });
  await expect(dialog.getByLabel("Location")).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Browse…" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(dialog.getByRole("button", { name: "Update", exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Shift+Tab");
  await expect(dialog.getByRole("button", { name: "Close", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeFocused();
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
  state.loseResponse = false;
  await page.getByRole("button", { name: "Retry Save", exact: true }).click();
  await expect(page.getByText("Folder changes saved, waiting", { exact: true })).toBeVisible();
  expect(state.saves).toHaveLength(2);
  expect(state.saves[0]).toEqual(state.saves[1]);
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

test("pending scans and incomplete coverage remain distinct from full completion", async ({
  page,
}) => {
  const state = await fixture(page);
  state.phase = "active";
  state.runtimeReady = true;
  state.saved = { expected_revision: "old", backup_ids: [9001], additions: [] };
  state.scans = [{ location_id: 9001, state: "pending", last_error: "Waiting for a worker." }];
  await page.goto("/#/settings?section=music_roots");
  await expect(page.getByText("Active · Automatic scan pending", { exact: true })).toBeVisible();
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
  await expect(page.getByText("Current scan: Last scan incomplete", { exact: true })).toBeVisible();
  await expect(page.getByText("Some folders could not be read.", { exact: true })).toBeVisible();
});

test("per-folder scans keep polling after a later folder change", async ({ page }) => {
  const state = await fixture(page);
  state.phase = "active";
  state.runtimeReady = true;
  state.saved = { expected_revision: "old", backup_ids: [9001], additions: [] };
  state.locationScan = { location_id: 9001, state: "pending", last_error: null };
  await page.goto("/#/settings?section=music_roots");
  await expect(page.getByText("Active · Automatic scan pending", { exact: true })).toBeVisible();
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
  await expect(
    page.getByText("Active · Automatic scan interrupted", { exact: true }),
  ).toBeVisible();
  state.locationScan = { location_id: 9001, state: "failed", last_error: "The folder is offline." };
  await page.clock.runFor(3000);
  await expect(page.getByText("Active · Automatic scan failed", { exact: true })).toBeVisible();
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
  await expect(
    page.getByText("Active · Automatic scan needs attention", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("The automatic scan stopped.", { exact: true })).toBeVisible();
  await expect(page.getByText("Current scan: Scan in progress", { exact: true })).toBeVisible();
  await page.clock.install();
  state.coverage = "incomplete";
  state.locationError = "Some folders could not be read.";
  await page.clock.runFor(3000);
  await expect(page.getByText("Current scan: Last scan incomplete", { exact: true })).toBeVisible();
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
  await expect(page.getByRole("button", { name: "Change", exact: true })).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }),
  ).toBeDisabled();
  await expect(page.getByRole("button", { name: "Add backup", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});
