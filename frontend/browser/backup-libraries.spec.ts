import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  const response = await page.request.post("/__fixture/reset", {
    headers: { Origin: "http://127.0.0.1:4174", "x-domus-csrf": "1" },
    data: {},
  });
  expect(response.ok()).toBe(true);
});

test("several backup additions and removals use one Save and visible waiting", async ({ page }) => {
  let saves = 0;
  let pending: number | null = null;
  let applied = false;
  let failStatus = false;
  let requestId = "";
  let selection: { backup_ids: number[]; additions: string[] } | undefined;
  const original = await (await page.request.get("/api/locations?after=0&limit=100")).json();
  await page.route("**/api/locations?*", async (route) => {
    const existing = {
      id: 9001,
      root: "storage-root:generated-existing",
      display_path: "D:\\Existing-backup",
      kind: "backup",
      coverage: "unknown",
      observed_at: null,
      last_error: null,
      native_identity: "fixture",
      scan_only: false,
    };
    await route.fulfill({
      json: applied
        ? [
            ...original,
            ...selection!.additions.map((path, index) => ({
              ...existing,
              id: 9002 + index,
              display_path: path,
              root: `storage-root:generated-${index}`,
            })),
          ]
        : [...original, existing],
    });
  });
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: pending,
        pending_backup: pending !== null,
        pending_backup_set: pending !== null,
      },
    }),
  );
  await page.route("**/api/library/backups/**", async (route) => {
    expect(route.request().headers()["x-domus-csrf"]).toBe(
      route.request().method() === "POST" ? "1" : undefined,
    );
    if (route.request().url().endsWith("/inspect")) {
      const draft = route.request().postDataJSON();
      if (new Set(draft.additions).size !== draft.additions.length) {
        await route.fulfill({ status: 400, json: { error: "Duplicate backup folder." } });
        return;
      }
      await route.fulfill({
        json: {
          draft,
          review_token: "review",
          confirmation_paths: [],
          scan_only_paths: draft.additions.filter((path: string) => path.startsWith("\\\\")),
        },
      });
    } else if (route.request().method() === "POST") {
      saves++;
      const body = route.request().postDataJSON();
      requestId = body.request_id;
      selection = body.draft;
      pending = 77;
      await route.fulfill({ json: 77 });
    } else {
      if (failStatus) {
        await route.fulfill({ status: 503, json: { error: "Backup status is unavailable." } });
        return;
      }
      await route.fulfill({
        json: {
          id: 77,
          state: applied ? "active" : "approved",
          paths: selection?.additions ?? [],
          configuration_revision: applied ? "active" : null,
          last_error: null,
          waiting_reason: applied ? null : "Waiting for unfinished jobs.",
          runtime_ready: applied,
          review_token: "review",
          request_id: requestId,
        },
      });
    }
  });
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Add backup", exact: true }).click();
  const input = backups.getByLabel("Backup library folder");
  for (const path of ["D:\\Generated-backup", "\\\\generated-host\\Music"]) {
    await input.fill(path);
    await backups.getByRole("button", { name: "Add", exact: true }).click();
    await expect(backups.getByText(path, { exact: true })).toBeVisible();
  }
  expect(saves).toBe(0);
  await input.fill("D:\\Unsaved-backup");
  await input.press("Enter");
  const removeUnsaved = backups.getByRole("button", {
    name: "Remove D:\\Unsaved-backup",
    exact: true,
  });
  await removeUnsaved.focus();
  await removeUnsaved.press("Enter");
  await expect(backups.getByText("D:\\Unsaved-backup", { exact: true })).toHaveCount(0);
  await input.fill("D:\\Generated-backup");
  await backups.getByRole("button", { name: "Add", exact: true }).click();
  await expect(backups.getByText("Duplicate backup folder.", { exact: true })).toBeVisible();
  await backups.getByRole("button", { name: "Check backup changes" }).click();
  await backups.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await expect(backups.getByText("Pending removal", { exact: true })).toBeVisible();
  await backups
    .getByRole("button", { name: "Undo removal of D:\\Existing-backup", exact: true })
    .click();
  await expect(backups.getByText("Pending removal", { exact: true })).toHaveCount(0);
  await backups.getByRole("button", { name: "Remove D:\\Existing-backup", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(backups.getByText("Backup changes saved, waiting", { exact: true })).toBeVisible();
  expect(saves).toBe(1);
  expect(selection?.additions).toEqual(["D:\\Generated-backup", "\\\\generated-host\\Music"]);
  expect(selection?.backup_ids).not.toContain(9001);
  await expect(backups.getByRole("button", { name: /Restart/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  await page.screenshot({ path: test.info().outputPath("backup-waiting.png") });
  await page.clock.install();
  await page.clock.fastForward(130_000);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
  failStatus = true;
  await page.clock.runFor(2000);
  await expect(backups.getByText("Backup status is unavailable.", { exact: true })).toBeVisible();
  await expect(backups.getByText("Backup changes saved, waiting", { exact: true })).toHaveCount(0);
  failStatus = false;
  pending = null;
  applied = true;
  await page.clock.runFor(2000);
  await expect(backups.getByText("Backup libraries updated", { exact: true })).toBeVisible();
});

test("a lost Save response reads the saved batch without another submission", async ({ page }) => {
  let saves = 0;
  let requestId = "";
  const saved = () => ({
    id: 78,
    state: "approved",
    paths: ["D:\\Generated-backup"],
    configuration_revision: null,
    last_error: null,
    waiting_reason: "Waiting for unfinished jobs.",
    runtime_ready: false,
    review_token: "review",
    request_id: requestId,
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
  await page.route("**/api/library/backups/**", async (route) => {
    if (route.request().url().endsWith("/inspect")) {
      await route.fulfill({
        json: {
          draft: route.request().postDataJSON(),
          review_token: "review",
          confirmation_paths: [],
          scan_only_paths: [],
        },
      });
    } else if (route.request().method() === "POST") {
      saves++;
      requestId = route.request().postDataJSON().request_id;
      await route.abort("failed");
    } else {
      await route.fulfill({ json: saved() });
    }
  });
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Add backup", exact: true }).click();
  await backups.getByLabel("Backup library folder").fill("D:\\Generated-backup");
  await backups.getByRole("button", { name: "Add", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(backups.getByText("Save is not confirmed.", { exact: false })).toBeVisible();
  await backups.getByRole("button", { name: "Check saved change", exact: true }).click();
  await expect(backups.getByText("Backup changes saved, waiting", { exact: true })).toBeVisible();
  expect(saves).toBe(1);
  await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
});

test("a legacy single-backup approval remains visible and can be cancelled", async ({ page }) => {
  let pending = true;
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: pending ? 79 : null,
        pending_backup: pending,
        pending_backup_set: false,
      },
    }),
  );
  await page.route("**/api/library/primary/changes/79**", async (route) => {
    if (route.request().url().endsWith("/cancel")) pending = false;
    await route.fulfill({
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
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Check saved change", exact: true }).click();
  await expect(backups.getByText("D:\\Legacy-backup", { exact: true })).toBeVisible();
  await expect(
    backups.getByRole("button", { name: "Restart and apply backup library" }),
  ).toBeVisible();
  await backups.getByRole("button", { name: "Cancel saved change", exact: true }).click();
  await expect(backups.getByRole("table", { name: "Backup folders" })).toBeVisible();
});

test("a failed saved batch remains visible after Settings reload", async ({ page }) => {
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
  await page.route("**/api/library/backups/changes", (route) =>
    route.fulfill({
      json: {
        id: 80,
        state: "failed",
        paths: ["D:\\Changed-backup"],
        configuration_revision: null,
        last_error: "The backup folder changed. Check the folder again.",
        waiting_reason: null,
        runtime_ready: false,
        review_token: "review",
        request_id: "failed-review",
      },
    }),
  );
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await expect(backups.getByText("Backup changes failed", { exact: true })).toBeVisible();
  await page.reload();
  await expect(backups.getByText("Backup changes failed", { exact: true })).toBeVisible();
  await expect(
    backups.getByText("The backup folder changed. Check the folder again.", { exact: true }),
  ).toBeVisible();
});

test("a reopened backup batch reports cancellation and unblocks primary settings", async ({
  page,
}) => {
  let pending = true;
  await page.route("**/api/library/primary/control", (route) =>
    route.fulfill({
      json: {
        available: true,
        reason: null,
        pending_change_id: pending ? 81 : null,
        pending_backup: pending,
        pending_backup_set: pending,
      },
    }),
  );
  await page.route("**/api/library/primary/changes/81/cancel", (route) => {
    pending = false;
    return route.fulfill({ json: {} });
  });
  await page.route("**/api/library/backups/changes/81", (route) =>
    route.fulfill({
      json: {
        id: 81,
        state: pending ? "approved" : "failed",
        paths: [],
        configuration_revision: null,
        last_error: pending ? null : "Cancelled before activation.",
        waiting_reason: pending ? "Waiting for unfinished jobs." : null,
        runtime_ready: false,
        review_token: "review",
        request_id: "cancelled-review",
      },
    }),
  );
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  const primary = page.getByRole("region", { name: "Primary library", exact: true });
  await primary.getByRole("button", { name: /Change/ }).click();
  await expect(
    primary.getByText("Finish or cancel the saved change", { exact: false }),
  ).toBeVisible();
  await backups.getByRole("button", { name: "Cancel saved change", exact: true }).click();
  await expect(backups.getByText("Backup changes cancelled", { exact: true })).toBeVisible();
  await expect(primary.getByLabel("Primary library folder", { exact: true })).toBeEnabled();
});

test("retrying a confirmed failed backup batch requires review and a new Save ID", async ({
  page,
}) => {
  const ids: string[] = [];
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
  await page.route("**/api/library/backups/**", (route) => {
    const request = route.request();
    if (request.url().endsWith("/inspect")) {
      return route.fulfill({
        json: {
          draft: request.postDataJSON(),
          review_token: "review",
          confirmation_paths: [],
          scan_only_paths: [],
        },
      });
    }
    if (request.method() === "POST") {
      ids.push(request.postDataJSON().request_id);
      return route.fulfill({ json: 81 + ids.length });
    }
    return route.fulfill({
      json: request.url().endsWith("/changes")
        ? null
        : {
            id: 81 + ids.length,
            state: ids.length === 1 ? "failed" : "approved",
            paths: ["D:\\Generated-backup"],
            configuration_revision: null,
            last_error: ids.length === 1 ? "The backup folder changed." : null,
            waiting_reason: null,
            runtime_ready: false,
            review_token: "review",
            request_id: ids.at(-1),
          },
    });
  });
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Add backup", exact: true }).click();
  await backups.getByLabel("Backup library folder").fill("D:\\Generated-backup");
  await backups.getByRole("button", { name: "Add", exact: true }).click();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(backups.getByText("Backup changes failed", { exact: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await backups.getByRole("button", { name: "Check backup changes", exact: true }).click();
  await save.click();
  await expect(backups.getByText("Backup changes saved, waiting", { exact: true })).toBeVisible();
  expect(new Set(ids).size).toBe(2);
});

test("required separation confirmation is explicit and blocks Save", async ({ page }) => {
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
  await page.route("**/api/library/backups/inspect", (route) =>
    route.fulfill({
      json: {
        draft: route.request().postDataJSON(),
        review_token: "review",
        confirmation_paths: ["D:\\Generated-backup", "\\\\generated-host\\Other-library"],
        scan_only_paths: [],
      },
    }),
  );
  await page.goto("/#/settings?section=music_roots");
  const backups = page.getByRole("region", { name: "Backup libraries", exact: true });
  await backups.getByRole("button", { name: "Add backup", exact: true }).click();
  await backups.getByLabel("Backup library folder").fill("D:\\Generated-backup");
  await backups.getByRole("button", { name: "Add", exact: true }).click();
  await expect(
    backups.getByText("\\\\generated-host\\Other-library", { exact: true }),
  ).toBeVisible();
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  await backups
    .getByRole("checkbox", { name: "I confirm that these folders are separate." })
    .check();
  await expect(save).toBeEnabled();
  for (const width of [375, 768, 1280, 1920]) {
    await page.setViewportSize({ width, height: 1000 });
    await expect(backups).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
    await page.screenshot({ path: test.info().outputPath(`backup-confirm-${width}.png`) });
  }
});
