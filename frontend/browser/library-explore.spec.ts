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

test("Download searches from its own field and from a library artist", async ({ page }) => {
  await page.route("**/api/discovery/**", (route) => route.abort());
  await page.route("**/library/summary", (route) =>
    route.fulfill({
      json: {
        artists: 1,
        albums: 0,
        songs: 3,
        recent_artists: [{ id: 1, name: "Saved artist", file_count: 3 }],
        recent_albums: [],
      },
    }),
  );
  await page.goto("/");
  await expect(
    page.getByText("Search online services for an artist, album or edition.", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent searches" })).toHaveCount(0);
  const find = page.getByRole("search", { name: "Find music" });
  await find.getByRole("searchbox").fill("  Typed name ");
  await find.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page).toHaveURL(/#\/search\?q=Typed%20name$/);
  await expect(page.getByRole("searchbox", { name: "Search music", exact: true })).toHaveValue(
    "Typed name",
  );
  await page.goBack();
  const recent = page.getByRole("region", { name: "Recent searches" });
  await expect(recent.getByRole("link", { name: "Typed name" })).toBeVisible();
  await page.getByRole("link", { name: "Saved artist 3 songs" }).click();
  await expect(page).toHaveURL(/#\/search\?q=Saved%20artist$/);
});

test("Explore runs and retries a local search with the shared Search control", async ({ page }) => {
  let artistReads = 0;
  await page.route("**/library/search/artists?**", (route) =>
    ++artistReads === 1
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: [{ id: 1, name: "Saved artist", file_count: 1 }] }),
  );
  await page.route("**/library/search/albums?**", (route) => route.fulfill({ json: [] }));
  await page.route("**/library/search/tracks?**", (route) => route.fulfill({ json: [] }));
  await page.goto("/#/library");
  const form = page.getByRole("search", { name: "Music library" });
  const field = form.getByRole("searchbox", { name: "Search this library" });
  await field.fill("  Saved artist ");
  await field.press("Enter");
  await expect(page).toHaveURL(/q=Saved\+artist$/);
  await expect(
    page.getByText("Some search results are unavailable. Select Search to try again."),
  ).toBeVisible();
  await form.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("link", { name: "Saved artist 1 song" })).toBeVisible();
  expect(artistReads).toBe(2);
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
  const header = page.getByRole("searchbox", { name: "Search music", exact: true });
  const scope = page.getByRole("combobox", { name: "Search type" });
  const originalHistory = await page.evaluate(() => history.length);
  await search.fill("First artist ");
  await expect(page).toHaveURL(/q=First\+artist$/);
  await expect(header).toHaveValue("First artist");
  await expect(scope).toHaveValue("library");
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
  await header.fill("Album: Pending search");
  await tabs.getByRole("link", { name: "Folders" }).click();
  await expect(page.getByRole("heading", { name: "Folders" })).toBeVisible();
  await expect(header).toHaveValue("Album: Pending search");
  await scope.selectOption("album");
  await page.goBack();
  await expect(search).toHaveValue("First artist");
  await expect(header).toHaveValue("First artist");
  await expect(scope).toHaveValue("library");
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
