import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Location } from "../src/generated/Location";
import type { Entry } from "../src/generated/Entry";
import type { LibraryCoverage } from "../src/generated/LibraryCoverage";
import { useResource } from "./hooks";
import { Library, RootAvailability, entryName, parentFolder } from "./Library";

vi.mock("./hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hooks")>()),
  useResource: vi.fn(),
}));

const root: Location = {
  id: 1,
  kind: "main",
  root: "generated-root",
  coverage: "complete",
  observed_at: 1,
  last_error: null,
  native_identity: "generated-identity",
};
const entry: Entry = {
  id: 1,
  relative_path: "Artist/Album",
  kind: "directory",
  size: null,
  modified_at: null,
  present: true,
  scan_id: 1,
};
const refresh = vi.fn();
const completeCoverage: LibraryCoverage = {
  location_id: 1,
  coverage: "complete",
  observed_at: 1,
  last_error: null,
  metadata_files: 0,
  metadata_issues: 0,
  unobserved_files: 0,
  folder_state: null,
  folder_observed_at: null,
  folder_error: null,
};

function render(
  locations: Location[],
  data: Entry[] | undefined,
  error?: Error,
  loading = false,
  route = "/library?view=folders",
  coverage = { data: completeCoverage, error: undefined as Error | undefined },
) {
  vi.mocked(useResource)
    .mockReturnValueOnce({ data, error, loading, refresh })
    .mockReturnValueOnce({ ...coverage, loading: false, refresh });
  return renderToStaticMarkup(<Library locations={locations} route={route} />);
}

beforeEach(() => vi.mocked(useResource).mockReset());

describe("read-only library", () => {
  it("requires an explicit root check and does not equate indexed coverage with reachability", () => {
    const markup = renderToStaticMarkup(<RootAvailability id={1} />);
    expect(markup).toContain("Check folder access");
    expect(markup).toContain("Folder access is not confirmed");
    expect(markup).toContain("does not scan or change files");
    expect(markup).not.toContain("opened the folder on the last check");
  });
  it("uses library identifiers, not native path rules, for folder navigation", () => {
    expect(parentFolder("Artist/Album")).toBe("Artist");
    expect(parentFolder("Artist")).toBe("");
    expect(parentFolder("")).toBe("");
    expect(entryName("Artist/Album")).toBe("Album");
    expect(entryName("Artist/Album/Track.mp3")).toBe("Track.mp3");
    expect(entryName("Artist")).toBe("Artist");
  });

  it("links setup without suggesting that browsing scans or changes media", () => {
    const markup = render([], []);
    expect(markup).toContain("No primary library");
    expect(markup).toContain('href="#/settings"');
    expect(markup).toContain("explicit scan");
  });

  it("opens the integrated explorer with local results and catalog links", () => {
    const coverage: LibraryCoverage = {
      location_id: 1,
      coverage: "incomplete",
      observed_at: 10,
      last_error: null,
      metadata_files: 3,
      metadata_issues: 0,
      unobserved_files: 1,
      folder_state: null,
      folder_observed_at: null,
      folder_error: null,
    };
    vi.mocked(useResource)
      .mockReturnValueOnce({ data: undefined, error: undefined, loading: false, refresh })
      .mockReturnValueOnce({ data: coverage, error: undefined, loading: false, refresh })
      .mockReturnValueOnce({
        data: [{ id: 5, name: "Artist", file_count: 2 }],
        error: undefined,
        loading: false,
        refresh,
      })
      .mockReturnValueOnce({
        data: [
          {
            id: 10,
            artist_id: 5,
            artist: "Artist",
            title: "Album",
            folder: "Album",
            file_count: 2,
            cover: null,
          },
        ],
        error: undefined,
        loading: false,
        refresh,
      })
      .mockReturnValueOnce({
        data: [
          {
            id: 20,
            relative_path: "Artist/Album/Track.mp3",
            present: true,
            scan_id: 1,
            observed_at: 10,
            metadata: {
              status: "tagged",
              tags: { title: "Track", artists: ["Artist"], album_artists: [], album: "Album" },
            },
          },
        ],
        error: undefined,
        loading: false,
        refresh,
      });
    const markup = renderToStaticMarkup(
      <Library locations={[root]} route="/library?view=explore&q=Artist" />,
    );
    expect(markup).toContain("<h1>Your Music library</h1>");
    expect(markup).toContain("The last scan is incomplete or had a problem");
    expect(markup).toContain("No match does not prove that music is absent");
    expect(markup).toContain('href="#/library-scans"');
    expect(markup).toContain('href="#/search?q=Artist"');
    expect(markup).toContain("album=10");
    expect(markup).toContain("entry=20");
    expect(markup).toContain("Find in Music catalog");
    expect(markup).not.toContain("Start Download");
  });

  it("shows collection counts and recent additions, or says when nothing is indexed", () => {
    const home = (songs: number) => {
      vi.mocked(useResource).mockReset();
      vi.mocked(useResource)
        .mockReturnValue({ data: undefined, error: undefined, loading: false, refresh })
        .mockReturnValueOnce({
          data: {
            artists: songs && 1,
            albums: songs && 1,
            songs,
            recent_artists: songs ? [{ id: 5, name: "Newest artist", file_count: 1 }] : [],
            recent_albums: songs
              ? [
                  {
                    id: 10,
                    artist_id: 5,
                    artist: "Newest artist",
                    title: "Newest album",
                    folder: "",
                    file_count: 1,
                    cover: 30,
                  },
                ]
              : [],
          },
          error: undefined,
          loading: false,
          refresh,
        });
      return renderToStaticMarkup(<Library locations={[root]} />);
    };
    const filled = home(1234);
    expect(filled).toContain("1,234");
    expect(filled).toContain("Recently added albums");
    expect(filled).toContain("Recently added artists");
    expect(filled).toContain("/api/locations/1/library/files/30/preview");
    expect(filled).toContain("view=folders");
    expect(home(0)).toContain("No music found yet");
  });

  it("browses only the primary library, even when a link names a backup", () => {
    const markup = render(
      [{ ...root, id: 2, kind: "backup" }, root],
      [],
      undefined,
      false,
      "/library?location=2&view=folders&folder=Not%20in%20the%20primary",
    );
    expect(markup).toContain("location=1");
    expect(markup).not.toContain("location=2");
    expect(markup).not.toContain("Not in the primary");
    expect(markup).not.toContain("<select");
    expect(vi.mocked(useResource).mock.calls[0]?.[1]).toBe("1::0");
  });

  it("keeps the folder in a link to the current primary", () => {
    const markup = render(
      [root],
      [],
      undefined,
      false,
      "/library?location=1&view=folders&folder=Artist",
    );
    expect(markup).toContain(">Artist</button>");
    expect(vi.mocked(useResource).mock.calls[0]?.[1]).toBe("1:Artist:0");
    expect(vi.mocked(useResource).mock.calls[1]?.[1]).toBe("1:Artist");
  });

  it("shows bounded index entries and keeps confirmed absence distinct", () => {
    const markup = render(
      [root],
      [
        entry,
        { ...entry, id: 2, relative_path: "Artist/Track.mp3", kind: "file", present: false },
        { ...entry, id: 3, relative_path: "Artist/Shortcut", kind: "unsafe_link" },
        { ...entry, id: 4, relative_path: "Artist/Other entry", kind: "other" },
      ],
    );
    expect(markup).toContain(">Album</button>");
    expect(markup).toContain(">Track.mp3</a>");
    expect(markup).toContain("<span>Shortcut</span>");
    expect(markup).toContain(">Unsafe link</span>");
    expect(markup).toContain("<span>Other entry</span>");
    expect(markup).toContain(">Other</span>");
    expect(markup).not.toMatch(/entry=[34]/);
    expect(markup).toContain("Not present in last complete observation");
    expect(markup).not.toContain("No indexed entries");
    expect(markup).not.toContain("Delete");
    expect(markup).not.toContain("Start Download");
  });

  it("does not turn failed or pending reads into an empty folder claim", () => {
    const failed = render([root], [], new Error("Index unavailable"));
    expect(failed).toContain("Index unavailable");
    expect(failed).toContain("not a current filesystem check");
    expect(failed).not.toContain("No indexed entries");
    expect(render([root], [], undefined, true)).not.toContain("No indexed entries");
    const empty = render([root], []);
    expect(empty).toContain("No indexed entries");
    expect(empty).toContain("Incomplete coverage does not confirm");
  });

  it("warns about an incomplete or failed scan without showing scan details", () => {
    const markup = render([root], [], undefined, false, undefined, {
      data: {
        ...completeCoverage,
        coverage: "unknown",
        observed_at: null,
        last_error: "Drive unavailable",
      },
      error: undefined,
    });
    expect(markup).toContain("The last scan is incomplete or had a problem");
    expect(markup).toContain('href="#/library-scans"');
    expect(markup).not.toContain("Drive unavailable");
    const complete = render([root], []);
    expect(complete).not.toContain("had a problem");
    expect(complete).not.toContain("Saved location coverage");
    const failed = render([root], [], undefined, false, undefined, {
      data: { ...completeCoverage, coverage: "unknown", observed_at: null },
      error: new Error("Coverage read failed"),
    });
    expect(failed).toContain("Saved scan status is unavailable");
    expect(failed).not.toContain("The last scan is incomplete or had a problem");
  });
});
