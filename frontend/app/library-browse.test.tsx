import { renderToStaticMarkup } from "react-dom/server";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useResource } from "./hooks";
import { LibraryBrowser, LibraryFileDetails, FolderRefresh, ScanStatus } from "./LibraryBrowse";
import { groupByLetter } from "./LibraryIndex";
import { LocalMatches } from "./LocalMatches";
import type { Location } from "../src/generated/Location";

vi.mock("./hooks", async (original) => ({
  ...(await original<typeof import("./hooks")>()),
  useResource: vi.fn(),
}));

vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return { ...actual, useState: vi.fn(actual.useState) };
});

const root: Location = {
  id: 1,
  kind: "main",
  root: "generated-root",
  coverage: "complete",
  observed_at: 1,
  last_error: null,
  native_identity: "generated-identity",
};
const coverage = {
  location_id: 1,
  coverage: "incomplete",
  observed_at: 1,
  last_error: "Drive unavailable",
  metadata_files: 2,
  metadata_issues: 1,
  unobserved_files: 3,
  folder_state: null,
  folder_observed_at: null,
  folder_error: null,
};
function resource(data: unknown, error?: Error, loading = false) {
  return { data, error, loading, refresh: vi.fn() };
}
beforeEach(() => vi.mocked(useResource).mockReset());

describe("indexed Library evidence", () => {
  it("does not warn when complete coverage reports no files without current details", () => {
    const observed = { ...coverage, ...root, unobserved_files: 0 };
    expect(renderToStaticMarkup(<ScanStatus coverage={observed} />)).toBe("");
  });

  it("keeps duplicate album folders visible and links local identifiers", () => {
    vi.mocked(useResource)
      .mockReturnValueOnce(resource([]))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(coverage))
      .mockReturnValueOnce(
        resource({
          letters: [{ letter: "A", count: 2 }],
          offset: 0,
          items: [
            { id: 10, title: "Album", artist: "Artist", folder: "original", file_count: 2 },
            { id: 11, title: "Album", artist: "Artist", folder: "other", file_count: 3 },
          ],
        }),
      );
    const markup = renderToStaticMarkup(
      <LibraryBrowser
        location={1}
        view="albums"
        artist={undefined}
        album={undefined}
        entry={undefined}
      />,
    );
    expect(markup).toContain("original");
    expect(markup).toContain("other");
    expect(markup).toContain("album=10");
    expect(markup).toContain("album=11");
    expect(markup).not.toContain("Jump to letter");
    expect(markup).not.toContain('id="library-letter-A"');
    expect(markup).toContain("The last scan is incomplete or had a problem");
    expect(markup).not.toContain("Drive unavailable");
    expect(markup).not.toContain("Start Download");
  });

  it("does not turn a failed album read into a no-match claim", () => {
    vi.mocked(useResource)
      .mockReturnValueOnce(resource([]))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(coverage))
      .mockReturnValueOnce(resource(undefined, new Error("Index offline")));
    const markup = renderToStaticMarkup(
      <LibraryBrowser
        location={1}
        view="albums"
        artist={undefined}
        album={undefined}
        entry={undefined}
      />,
    );
    expect(markup).toContain("Index offline");
    expect(markup).not.toContain("No indexed albums on this page");
  });

  it("splits a later page into the groups from its snapshot", () => {
    const counts = [
      { letter: "#", count: 1 },
      { letter: "B", count: 2 },
      { letter: "Other", count: 1 },
    ];
    expect(groupByLetter(["2nd B", "Ö"], counts, 2)).toEqual([
      { letter: "B", items: ["2nd B"] },
      { letter: "Other", items: ["Ö"] },
    ]);
  });

  it("offers one selector button for each letter and disables the empty letters", () => {
    vi.mocked(useResource)
      .mockReturnValueOnce(resource([]))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(coverage))
      .mockReturnValueOnce(
        resource({
          letters: [
            { letter: "#", count: 1 },
            { letter: "M", count: 24 },
          ],
          offset: 0,
          items: [
            { id: 1, name: "2 Unlimited", file_count: 1 },
            { id: 2, name: "Moby", file_count: 4 },
          ],
        }),
      );
    const markup = renderToStaticMarkup(
      <LibraryBrowser
        location={1}
        view="artists"
        artist={undefined}
        album={undefined}
        entry={undefined}
      />,
    );
    const button = (name: string) =>
      markup.match(new RegExp(`<button[^>]*aria-label="${name}"[^>]*>`))?.[0];
    expect(markup.indexOf("2 Unlimited")).toBeLessThan(markup.indexOf('id="library-letter-M"'));
    expect(button("M")).toContain('aria-current="true"');
    expect(button("Numbers and symbols")).not.toContain("disabled");
    expect(button("Z")).toContain("disabled");
    expect(button("Other letters")).toBeUndefined();
  });

  it("shows the selected artist name when the artist has no indexed albums", () => {
    vi.mocked(useResource)
      .mockReturnValueOnce(resource([]))
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource({ id: 5, name: "Artist without albums", file_count: 3 }))
      .mockReturnValueOnce(resource(coverage));
    const markup = renderToStaticMarkup(
      <LibraryBrowser location={1} view="albums" artist={5} album={undefined} entry={undefined} />,
    );
    expect(markup).toContain("<h1>Artist without albums</h1>");
    expect(markup).toContain("No indexed albums on this page");
  });

  it("shows failed metadata without invented tags or an automatic JPEG read", () => {
    vi.mocked(useResource).mockReturnValue(
      resource({
        id: 1,
        relative_path: "unknown.mp3",
        present: true,
        observed_at: 1,
        metadata: {
          status: "invalid",
          error: "Malformed metadata",
          size: 12,
          tags: { artists: [], album_artists: [], identifiers: {}, embedded_cover: false },
          audio: { duration_ms: null },
        },
      }),
    );
    const markup = renderToStaticMarkup(<LibraryFileDetails location={1} entry={1} />);
    expect(markup).toContain("Malformed metadata");
    expect(markup).toContain("<dd>Unknown</dd>");
    expect(markup).not.toContain("<img");
    expect(markup).toContain("do not prove an exact edition");
  });

  it("keeps folder disk refresh explicit and respects read-only policy", () => {
    vi.mocked(useResource).mockReturnValue(resource(undefined));
    const markup = renderToStaticMarkup(<FolderRefresh location={1} folder="selected" readOnly />);
    expect(markup).toMatch(/<button[^>]*disabled[^>]*>Refresh folder from disk/);
    expect(markup).toContain("direct entries only");
    expect(markup).toContain("System settings are read-only");
    expect(markup).not.toContain("Folder refresh completed");
  });

  it("allows explicit recovery when saved folder state still says scanning", () => {
    vi.mocked(useResource)
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource({ ...coverage, folder_state: "scanning" }));
    const markup = renderToStaticMarkup(
      <FolderRefresh location={1} folder="selected" readOnly={false} />,
    );
    expect(markup).toContain("Saved folder state: scanning");
    expect(markup).not.toMatch(/<button[^>]*disabled[^>]*>Refresh folder from disk/);
  });

  it("reloads album members and assets without offering a separate folder scan", () => {
    const song = (id: number, track: string) => ({
      id,
      relative_path: `selected/${id}.mp3`,
      metadata: {
        status: "tagged",
        tags: { title: `Song ${track}`, track, disc: null },
        audio: { duration_ms: 61_000 },
      },
    });
    vi.mocked(useState)
      .mockReturnValueOnce([[0], vi.fn()])
      .mockReturnValueOnce([3, vi.fn()]);
    vi.mocked(useResource)
      .mockReturnValue(resource({ items: [], next: null }))
      .mockReturnValueOnce(resource([]))
      .mockReturnValueOnce(
        resource({
          id: 10,
          title: "Discovery",
          artist: "Daft Punk",
          folder: "selected",
          file_count: 1,
          cover: null,
        }),
      )
      .mockReturnValueOnce(resource(undefined))
      .mockReturnValueOnce(resource(coverage))
      .mockReturnValueOnce(resource({ items: [song(2, "2/12"), song(1, "10/12")], next: null }));
    const markup = renderToStaticMarkup(
      <LibraryBrowser location={1} view="albums" artist={undefined} album={10} entry={undefined} />,
    );
    expect(markup.indexOf("Song 2/12")).toBeLessThan(markup.indexOf("Song 10/12"));
    expect(markup).toContain("1:01");
    expect(markup).toContain(
      'href="#/search?q=Discovery&amp;type=album">Find this album in Music catalog',
    );
    const keys = vi.mocked(useResource).mock.calls.map((call) => call[1]);
    expect(keys).toContain("1:10:false:undefined:3");
    expect(keys).toContain("1:10:true:undefined:3");
    expect(keys).not.toContain("1:selected:3");
    expect(markup).toContain('href="#/library-scans"');
    expect(markup).not.toContain("Refresh folder from disk");
  });

  it.each([true, false])(
    "hides an open JPEG preview during a pending or failed reload (%s)",
    (loading) => {
      vi.mocked(useState).mockReturnValueOnce([true, vi.fn()]);
      vi.mocked(useResource).mockReturnValue(
        resource(
          {
            id: 1,
            relative_path: "cover.jpg",
            present: true,
            observed_at: 1,
            metadata: {
              status: "asset",
              tags: { artists: [], album_artists: [], identifiers: {} },
              audio: {},
            },
          },
          loading ? undefined : new Error("Reload failed"),
          loading,
        ),
      );
      const markup = renderToStaticMarkup(<LibraryFileDetails location={1} entry={1} />);
      expect(markup).toContain("Hide JPEG preview");
      expect(markup).not.toContain("<img");
    },
  );

  it("reloads saved file details with the index revision", () => {
    vi.mocked(useState)
      .mockReturnValueOnce([[0], vi.fn()])
      .mockReturnValueOnce([3, vi.fn()]);
    vi.mocked(useResource).mockReturnValue(resource(undefined));
    renderToStaticMarkup(
      <LibraryBrowser location={1} view="file" artist={undefined} album={undefined} entry={5} />,
    );
    expect(vi.mocked(useResource).mock.calls.map((call) => call[1])).toContain("1:5:3");
  });

  it("searches only the primary library for local matches and discloses its basis", () => {
    vi.mocked(useResource).mockReturnValue(
      resource({
        coverage: { ...coverage, coverage: "complete", last_error: null },
        matches: [
          {
            query_index: 0,
            artist_id: 5,
            albums: [
              { id: 10, folder: "original" },
              { id: 11, folder: "other" },
            ],
          },
        ],
      }),
    );
    const markup = renderToStaticMarkup(
      <LocalMatches
        locations={[{ ...root, id: 2, kind: "backup", root: "generated-backup" }, root]}
        query={{ artist: "Artist", album: "Album" }}
      />,
    );
    expect(markup).toContain("Saved artist and album tags only");
    expect(markup).toContain("do not confirm an exact edition");
    expect(markup).toContain("Some files do not have current music details");
    expect(markup).toContain('href="#/library-scans"');
    expect(markup).not.toContain("<select");
    expect(markup).not.toContain("backup");
    expect(vi.mocked(useResource).mock.calls[0]?.[1]).toMatch(/^1:/);
    expect(markup).toContain("location=1");
    expect(markup).not.toContain("location=2");
    expect(markup).toContain("Browse all indexed artist albums");
    expect(markup).toContain("Possible tag match · original");
    expect(markup).toContain("Possible tag match · other");
  });

  it("labels retained failed match reads as stale rather than confirmed absence", () => {
    vi.mocked(useResource).mockReturnValue(resource(undefined, new Error("Match read failed")));
    const markup = renderToStaticMarkup(
      <LocalMatches locations={[root]} query={{ artist: "Artist", album: "Album" }} />,
    );
    expect(markup).toContain("unavailable or stale");
    expect(markup).not.toContain("No indexed album match");
  });
});
