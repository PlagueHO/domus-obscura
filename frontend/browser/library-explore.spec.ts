import { expect, test } from "@playwright/test";

test("Library retries a failed setup read instead of claiming no primary exists", async ({
  page,
}) => {
  let reads = 0;
  await page.route("**/api/library/setup", (route) =>
    ++reads === 1 ? route.fulfill({ status: 503 }) : route.continue(),
  );
  await page.goto("/#/library");
  await expect(page.getByText("Library setup is unavailable")).toBeVisible();
  await expect(page.getByText("No primary library")).toHaveCount(0);
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(page.getByRole("searchbox", { name: "Search this library" })).toBeVisible();
  expect(reads).toBe(2);
});

test("Explore saves the query and keeps paging focus while new results load", async ({ page }) => {
  const firstArtists = Array.from({ length: 20 }, (_, i) => ({
    id: i + 1,
    name: `First artist ${i + 1}`,
    file_count: 1,
  }));
  let releasePage!: () => void;
  const newPage = new Promise<void>((resolve) => {
    releasePage = resolve;
  });
  await page.route("**/library/search/artists?**", async (route) => {
    const after = new URL(route.request().url()).searchParams.get("after");
    if (after === "0") return route.fulfill({ json: firstArtists });
    await newPage;
    await route.fulfill({ json: [{ id: 21, name: "Second page artist", file_count: 1 }] });
  });
  await page.route("**/library/search/albums?**", (route) => route.fulfill({ json: [] }));
  await page.route("**/library/search/tracks?**", (route) => route.fulfill({ json: [] }));
  await page.goto("/#/library?location=1&view=explore");
  const search = page.getByRole("searchbox", { name: "Search this library" });
  const originalHistory = await page.evaluate(() => history.length);
  await search.fill("First artist ");
  await expect(page).toHaveURL(/q=First\+artist$/);
  await expect(search).toHaveValue("First artist ");
  await expect(search).toBeFocused();
  expect(await page.evaluate(() => history.length)).toBe(originalHistory);

  const artists = page.getByRole("region", { name: "Artists" });
  const results = artists.getByRole("group", { name: "Artists results" });
  const next = artists.getByRole("button", { name: "Next page" });
  const albums = page.getByRole("region", { name: "Albums" });
  const songs = page.getByRole("region", { name: "Songs" });
  await expect(results).toContainText("First artist 1");
  await next.focus();
  await page.keyboard.press("Enter");
  try {
    await expect(results).toBeFocused();
    await expect(results).not.toContainText("First artist 1");
    await expect(next).toBeDisabled();
    await expect(albums).toContainText("No albums match.");
    await expect(songs).toContainText("No songs match.");
  } finally {
    releasePage();
  }
  await expect(results).toContainText("Second page artist");
  await expect(results).toBeFocused();

  const tabs = page.getByRole("navigation", { name: "Library views" });
  await tabs.getByRole("link", { name: "Folders" }).click();
  await expect(page.getByRole("heading", { name: "Folders" })).toBeVisible();
  await page.goBack();
  await expect(search).toHaveValue("First artist");
  await expect(results).toContainText("First artist 1");
  await search.fill("");
  await expect(page).not.toHaveURL(/q=/);
  expect(await page.evaluate(() => history.length)).toBe(originalHistory + 1);
});

test("Folders refreshes saved entries and scan status together", async ({ page }) => {
  let entries = 0;
  let coverage = 0;
  await page.route("**/locations/1/entries?**", (route) => {
    const folder = new URL(route.request().url()).searchParams.get("folder");
    expect(folder).toBe("");
    return route.fulfill({
      json: [
        {
          id: 1,
          relative_path: `Saved file ${++entries}`,
          kind: "file",
          size: null,
          modified_at: null,
          present: true,
          scan_id: 1,
        },
      ],
    });
  });
  await page.route("**/locations/1/library/coverage?**", (route) => {
    const folder = new URL(route.request().url()).searchParams.get("folder");
    expect(folder).toBe("");
    return ++coverage === 1
      ? route.fulfill({
          json: {
            location_id: 1,
            coverage: "unknown",
            observed_at: null,
            last_error: null,
            metadata_files: 0,
            metadata_issues: 0,
            unobserved_files: 0,
            folder_state: null,
            folder_observed_at: null,
            folder_error: null,
          },
        })
      : route.fulfill({ status: 503 });
  });
  await page.goto("/#/library?location=2&view=folders&folder=Not%20in%20the%20primary");
  const scanLink = page.getByRole("link", { name: "Check Library scans", exact: true });
  await expect(scanLink).toBeVisible();
  await expect(page.getByRole("link", { name: "Saved file 1" })).toBeVisible();
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("link", { name: "Saved file 2" })).toBeVisible();
  await expect(page.getByText("Saved scan status is unavailable.", { exact: false })).toBeVisible();
  await expect(scanLink).toHaveCount(0);
});
