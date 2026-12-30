import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Search, nextArtistOffset } from "./Search";
import { EditionChoices, editionLabel } from "./Catalog";
import { useResource } from "./hooks";
import { parseMusicQuery } from "./MusicSearchScope";

vi.mock("./hooks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./hooks")>()),
  useResource: vi.fn(() => ({
    data: { version: 1, enabled: true, host_enabled: true, discovery_enabled: true },
    error: undefined,
    loading: false,
    refresh: vi.fn(),
  })),
}));

afterEach(() => vi.useRealTimers());

describe("scoped provider search", () => {
  it("keeps the exact current edition in a paged dropdown without inventing approval or ranking", () => {
    const current = {
      id: "current-id",
      title: "Exact <edition>",
      artist: "Generated artist",
      date: "2024",
      country: "NZ",
      disambiguation: "First issue",
      status: "Official",
      group: null,
    };
    const other = { ...current, id: "other-id", disambiguation: "Reissue" };
    const markup = renderToStaticMarkup(
      <EditionChoices current={current} items={[other]} disabled />,
    );
    expect(markup).toContain('value="current-id" selected=""');
    expect(markup).toContain('value="other-id"');
    expect(markup).toContain("Exact &lt;edition&gt;");
    expect(markup).toContain("disabled");
    expect(markup).not.toContain("Recommended");
    expect(markup).not.toContain("Approve");
    expect(editionLabel(other)).toContain("Reissue");
    const samePage = renderToStaticMarkup(
      <EditionChoices current={current} items={[current, other]} disabled={false} />,
    );
    expect(samePage.match(/value="current-id"/g)).toHaveLength(1);
  });

  it("shows only the requested group and prompts for an empty query", () => {
    const markup = renderToStaticMarkup(<Search term="Generated artist" />);
    expect(markup).toContain('aria-label="Artists"');
    expect(markup).not.toContain("Albums and exact editions");
    const albums = renderToStaticMarkup(<Search term="Generated album" scope="album" />);
    expect(albums).toContain('aria-label="Albums and exact editions"');
    expect(albums).not.toContain('aria-label="Artists"');
    expect(renderToStaticMarkup(<Search term="  " />)).toContain("Enter an artist or album");
  });

  it("uses only recognized prefixes and leaves an empty command empty", () => {
    expect(parseMusicQuery("  aRtIsT: Artist: Name  ", "library")).toEqual({
      scope: "artist",
      term: "Artist: Name",
    });
    expect(parseMusicQuery("Live: 1986", "album")).toEqual({ scope: "album", term: "Live: 1986" });
    expect(parseMusicQuery("Library:  ", "artist")).toEqual({ scope: "library", term: "" });
  });

  it("offers Music Search settings when MusicBrainz is disabled", () => {
    vi.mocked(useResource).mockReturnValueOnce({
      data: { version: 2, enabled: false, host_enabled: true, discovery_enabled: true },
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });

    const markup = renderToStaticMarkup(<Search term="Generated artist" />);
    expect(markup).toContain("Music search is disabled");
    expect(markup).toContain('href="#/settings?section=music_search"');
    expect(markup).not.toContain('aria-label="Artists"');
  });

  it("does not start search on a metadata-only host", () => {
    vi.mocked(useResource).mockReturnValueOnce({
      data: { version: 1, enabled: true, host_enabled: true, discovery_enabled: false },
      error: undefined,
      loading: false,
      refresh: vi.fn(),
    });
    expect(renderToStaticMarkup(<Search term="Generated artist" />)).toContain(
      "MusicBrainz discovery is disabled in the host configuration.",
    );
  });

  it("offers a settings retry without showing results after a failed check", () => {
    vi.mocked(useResource).mockReturnValueOnce({
      data: { version: 1, enabled: true, host_enabled: true, discovery_enabled: true },
      error: new Error("Could not check music search settings"),
      loading: false,
      refresh: vi.fn(),
    });

    const markup = renderToStaticMarkup(<Search term="Generated artist" />);
    expect(markup).toContain("Could not check music search settings");
    expect(markup).toContain("Retry music search settings");
    expect(markup).not.toContain('aria-label="Artists"');
  });

  it("uses the provider cursor rather than assuming a full artist page", () => {
    const artist = {
      id: "artist",
      name: "Generated artist",
      sort_name: null,
      disambiguation: null,
      country: null,
      kind: null,
    };
    expect(nextArtistOffset({ offset: 24, count: 40, items: [artist] })).toBe(25);
    expect(nextArtistOffset({ offset: 39, count: 40, items: [artist] })).toBeNull();
    expect(nextArtistOffset({ offset: 24, count: 40, items: [] })).toBeNull();
  });
});
