import { useEffect, useRef, useState } from "react";
import type { Entry } from "../src/generated/Entry";
import type { Location } from "../src/generated/Location";
import type { LibraryAlbum } from "../src/generated/LibraryAlbum";
import type { LibraryArtist } from "../src/generated/LibraryArtist";
import type { LibraryCoverage } from "../src/generated/LibraryCoverage";
import type { LibraryFile } from "../src/generated/LibraryFile";
import type { LibrarySummary } from "../src/generated/LibrarySummary";
import { query, request } from "./api";
import { useCommand, useResource } from "./hooks";
import {
  Alert,
  Badge,
  Button,
  Card,
  Empty,
  EmptyState,
  HeaderCard,
  LoadingState,
  Pager,
  TextField,
} from "./components/ui";
import { FocusArt, Icon } from "./components/Media";
import { LibraryBrowser, ScanStatus, fileSize } from "./LibraryBrowse";
import {
  AlbumCards,
  ArtistCard,
  DoorCard,
  Shelf,
  coverUrl,
  libraryLink,
  plural,
} from "./LibraryCards";

export function parentFolder(folder: string): string {
  return folder.slice(0, Math.max(folder.lastIndexOf("/"), 0));
}

export function entryName(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

export function RootAvailability({ id }: { id: number }) {
  const [checked, setChecked] = useState(false);
  const command = useCommand();
  return (
    <section aria-label="Library root availability" className="root-availability">
      <div className="actions">
        <Button
          variant="secondary"
          disabled={command.busy}
          onClick={() =>
            void command.run(async () => {
              setChecked(false);
              await request<void>(`/api/locations/${id}/availability`);
              setChecked(true);
            })
          }
        >
          {command.busy ? "Checking root…" : "Check root availability"}
        </Button>
        <span role="status">
          {command.busy
            ? "Checking the saved root binding…"
            : checked
              ? "The bound root was available on the last check."
              : "Root availability is not confirmed."}
        </span>
      </div>
      <Alert error={command.error} />
      {Boolean(command.error) && (
        <p className="warning">
          The root could not be verified. It can be offline, inaccessible or changed. The saved
          index remains available. This error does not confirm that media is absent.
        </p>
      )}
      <p className="muted">
        This explicit check opens only the configured root. It does not scan folders, update
        coverage or change files. A successful check does not authorize a later write.
      </p>
    </section>
  );
}

const views = ["explore", "artists", "albums", "folders"];

export function Library({
  locations,
  route = "/library",
  pageKey,
  replacePage,
}: {
  locations: Location[];
  route?: string;
  pageKey?: number;
  replacePage?: (expected: string, next: string) => void;
}) {
  const params = new URLSearchParams(route.split("?")[1]);
  // A backup is an exact copy of the primary library, so only the primary library is browsed.
  const location = locations.find((item) => item.kind === "main");
  if (!location) {
    return (
      <>
        <header className="page-heading">
          <h1>Your Music library</h1>
        </header>
        <Card title="No primary library">
          <Empty>
            Choose a primary library folder in System settings, then request an explicit scan from
            Library scans.
          </Empty>
          <a href="#/settings">Open System settings</a>
          <p>
            <a href="#/library-scans">Open Library scans and backup checks</a>
          </p>
        </Card>
      </>
    );
  }
  const view = params.get("view") ?? "explore";
  const linkedLocation = params.get("location");
  return (
    <>
      <nav className="library-tabs" aria-label="Library views">
        {views.map((item) => (
          <a
            key={item}
            aria-current={item === view ? "page" : undefined}
            href={libraryLink(location.id, { view: item })}
          >
            {item[0]!.toUpperCase() + item.slice(1)}
          </a>
        ))}
      </nav>
      {view === "folders" ? (
        <LibraryFolders
          key={`${location.id}:${route}`}
          location={location}
          initialFolder={
            linkedLocation === null || linkedLocation === String(location.id)
              ? (params.get("folder") ?? "")
              : ""
          }
        />
      ) : view === "explore" ? (
        <LibraryExplorer
          key={`${location.id}:${pageKey ?? route}`}
          location={location.id}
          term={params.get("q") ?? ""}
          route={route}
          replacePage={replacePage}
        />
      ) : (
        <LibraryBrowser
          key={route}
          location={location.id}
          view={view}
          artist={Number(params.get("artist")) || undefined}
          album={Number(params.get("album")) || undefined}
          entry={Number(params.get("entry")) || undefined}
        />
      )}
    </>
  );
}

function LibraryHome({ location, summary }: { location: number; summary: LibrarySummary }) {
  if (summary.artists === 0 && summary.albums === 0 && summary.songs === 0)
    return (
      <EmptyState
        title="No music found yet"
        action={<a href="#/library-scans">Scan this library</a>}
      >
        Music appears here after a scan reads the song details. You can still look in Folders.
      </EmptyState>
    );
  const artists = libraryLink(location, { view: "artists" });
  const albums = libraryLink(location, { view: "albums" });
  return (
    <>
      <Shelf title="Your collection" icon="music" tone="amber" look="wash">
        <DoorCard
          href={artists}
          icon="account"
          tone="coral"
          title={plural(summary.artists, "artist")}
          hint="Meet who is in your library"
        />
        <DoorCard
          href={albums}
          icon="disc"
          tone="violet"
          title={plural(summary.albums, "album")}
          hint="Browse every album"
        />
        <DoorCard
          href={libraryLink(location, { view: "folders" })}
          icon="folder"
          tone="amber"
          title="Folders"
          hint="Browse by folder"
        />
      </Shelf>
      {summary.recent_albums.length > 0 && (
        <Shelf
          title="Recently added albums"
          icon="disc"
          tone="violet"
          look="ledge"
          action={<a href={albums}>All albums</a>}
        >
          <AlbumCards location={location} albums={summary.recent_albums} />
        </Shelf>
      )}
      {summary.recent_artists.length > 0 && (
        <Shelf
          title="Recently added artists"
          icon="account"
          tone="coral"
          look="spotlight"
          action={<a href={artists}>All artists</a>}
        >
          {summary.recent_artists.map((artist) => (
            <ArtistCard key={artist.id} location={location} artist={artist} />
          ))}
        </Shelf>
      )}
    </>
  );
}

function SearchGroup<T extends { id: number }>({
  title,
  search,
  items,
  loading,
  pages,
  setPages,
  children,
}: {
  title: string;
  search: string;
  items: T[] | undefined;
  loading: boolean;
  pages: number[];
  setPages: (pages: number[]) => void;
  children: React.ReactNode;
}) {
  const results = useRef<HTMLDivElement>(null);
  const changePage = (next: number[]) => {
    results.current?.focus();
    setPages(next);
  };
  return (
    <HeaderCard
      region
      title={title}
      actions={<a href={`#/search?${query({ q: search })}`}>Find in Music catalog</a>}
    >
      <div
        ref={results}
        role="group"
        aria-label={`${title} results`}
        aria-busy={loading}
        tabIndex={-1}
      >
        {children}
        {items?.length === 0 && <Empty>No {title.toLowerCase()} match.</Empty>}
      </div>
      <Pager
        busy={loading || !items}
        previous={pages.length > 1 ? () => changePage(pages.slice(0, -1)) : undefined}
        next={items?.length === 20 ? () => changePage([...pages, items.at(-1)!.id]) : undefined}
      />
    </HeaderCard>
  );
}

function LibraryExplorer({
  location,
  term: initial,
  route,
  replacePage,
}: {
  location: number;
  term: string;
  route: string;
  replacePage: ((expected: string, next: string) => void) | undefined;
}) {
  const [term, setTerm] = useState(initial);
  const [search, setSearch] = useState(term.trim());
  const [artistPages, setArtistPages] = useState([0]);
  const [albumPages, setAlbumPages] = useState([0]);
  const [trackPages, setTrackPages] = useState([0]);
  const debouncing = term.trim() !== search;
  const summary = useResource(
    (signal) => request<LibrarySummary>(`/api/locations/${location}/library/summary`, { signal }),
    String(location),
  );
  const coverage = useResource(
    (signal) => request<LibraryCoverage>(`/api/locations/${location}/library/coverage`, { signal }),
    String(location),
  );
  useEffect(() => {
    const next = term.trim();
    if (next === search) return;
    const timer = setTimeout(() => {
      const params = new URLSearchParams(route.split("?")[1]);
      if (next) params.set("q", next);
      else params.delete("q");
      const suffix = params.toString();
      replacePage?.(route, suffix ? `/library?${suffix}` : "/library");
      setSearch(next);
      setArtistPages([0]);
      setAlbumPages([0]);
      setTrackPages([0]);
    }, 250);
    return () => clearTimeout(timer);
  }, [term, search, route, replacePage]);
  const find = <T,>(kind: "artists" | "albums" | "tracks", after: number) =>
    [
      (signal: AbortSignal) =>
        search
          ? request<T[]>(
              `/api/locations/${location}/library/search/${kind}?${query({ q: search, after, limit: 20 })}`,
              { signal },
            )
          : Promise.resolve<T[]>([]),
      `${location}:${search}:${after}`,
    ] as const;
  const artists = useResource(...find<LibraryArtist>("artists", artistPages.at(-1) ?? 0));
  const albums = useResource(...find<LibraryAlbum>("albums", albumPages.at(-1) ?? 0));
  const tracks = useResource(...find<LibraryFile>("tracks", trackPages.at(-1) ?? 0));
  const busy = debouncing || artists.loading || albums.loading || tracks.loading;
  const failed = artists.error || albums.error || tracks.error;
  const currentArtists = debouncing || artists.loading || artists.error ? undefined : artists.data;
  const currentAlbums = debouncing || albums.loading || albums.error ? undefined : albums.data;
  const currentTracks = debouncing || tracks.loading || tracks.error ? undefined : tracks.data;
  const counts = summary.loading || summary.error ? undefined : summary.data;
  const covers = (counts?.recent_albums ?? [])
    .flatMap((album) => (album.cover === null ? [] : [coverUrl(location, album.cover)]))
    .slice(0, 4);
  return (
    <>
      <header className="focus-header library-hero">
        <div>
          <h1>Your Music library</h1>
          <p>Search for an artist, album or song in your library.</p>
          <p className="focus-flow">
            {counts
              ? [
                  plural(counts.artists, "artist"),
                  plural(counts.albums, "album"),
                  plural(counts.songs, "song"),
                ].join(" · ")
              : "Artists · Albums · Songs"}
          </p>
          <div className="library-search">
            <label htmlFor="library-search" className="visually-hidden">
              Search this library
            </label>
            <TextField
              id="library-search"
              type="search"
              value={term}
              maxLength={64}
              placeholder="Search artists, albums and songs"
              onChange={(event) => setTerm(event.target.value)}
            />
            <Button
              variant="secondary"
              icon={<Icon name="refresh" />}
              disabled={summary.loading || coverage.loading || busy}
              onClick={() => {
                summary.refresh();
                coverage.refresh();
                artists.refresh();
                albums.refresh();
                tracks.refresh();
              }}
            >
              Refresh
            </Button>
          </div>
        </div>
        <FocusArt covers={covers} />
      </header>
      <Alert error={coverage.error} />
      {coverage.data && !coverage.loading && !coverage.error && (
        <ScanStatus coverage={coverage.data} />
      )}
      {busy && <LoadingState label="Searching your library…" />}
      {Boolean(failed) && (
        <>
          <Alert error={failed} />
          <p className="warning">
            Some search results are unavailable. Select Refresh to try again.
          </p>
        </>
      )}
      {!search && !debouncing && (
        <>
          <Alert error={summary.error} />
          {summary.loading && <LoadingState label="Reading your collection…" />}
          {summary.data && !summary.loading && !summary.error && (
            <LibraryHome location={location} summary={summary.data} />
          )}
        </>
      )}
      {search && (
        <>
          <p className="muted">
            Names must start with your words. No match does not prove that music is absent.
          </p>
          <SearchGroup
            title="Artists"
            search={search}
            items={currentArtists}
            loading={debouncing || artists.loading}
            pages={artistPages}
            setPages={setArtistPages}
          >
            <div className="media-grid">
              {currentArtists?.map((artist) => (
                <ArtistCard key={artist.id} location={location} artist={artist} />
              ))}
            </div>
          </SearchGroup>
          <SearchGroup
            title="Albums"
            search={search}
            items={currentAlbums}
            loading={debouncing || albums.loading}
            pages={albumPages}
            setPages={setAlbumPages}
          >
            <div className="media-grid">
              <AlbumCards location={location} albums={currentAlbums ?? []} />
            </div>
          </SearchGroup>
          <SearchGroup
            title="Songs"
            search={search}
            items={currentTracks}
            loading={debouncing || tracks.loading}
            pages={trackPages}
            setPages={setTrackPages}
          >
            {currentTracks?.map((track) => (
              <div className="list-row" key={track.id}>
                <div>
                  <a href={libraryLink(location, { view: "file", entry: track.id })}>
                    {track.metadata.tags.title}
                  </a>
                  <p className="muted">
                    {[
                      track.metadata.tags.artists.join("; ") ||
                        track.metadata.tags.album_artists.join("; "),
                      track.metadata.tags.album,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
              </div>
            ))}
          </SearchGroup>
        </>
      )}
    </>
  );
}

function LibraryFolders({
  location,
  initialFolder,
}: {
  location: Location;
  initialFolder: string;
}) {
  const [view, setView] = useState({ folder: initialFolder, pages: [0] });
  const { folder, pages } = view;
  const after = pages.at(-1) ?? 0;
  const entries = useResource(
    (signal) =>
      request<Entry[]>(
        `/api/locations/${location.id}/entries?${query({ folder, after, limit: 50 })}`,
        { signal },
      ),
    `${location.id}:${folder}:${after}`,
  );
  const coverage = useResource(
    (signal) =>
      request<LibraryCoverage>(
        `/api/locations/${location.id}/library/coverage?${query({ folder })}`,
        { signal },
      ),
    `${location.id}:${folder}`,
  );
  const open = (path: string) => setView({ folder: path, pages: [0] });
  const page = (next: number[]) => setView({ folder, pages: next });
  const parts = folder ? folder.split("/") : [];
  return (
    <>
      <header className="page-heading">
        <h1>Folders</h1>
        <Button
          variant="secondary"
          disabled={entries.loading || coverage.loading}
          onClick={() => {
            entries.refresh();
            coverage.refresh();
          }}
        >
          Refresh
        </Button>
      </header>
      {coverage.loading ? (
        <LoadingState label="Reading saved scan status…" />
      ) : coverage.error || !coverage.data ? (
        <p role="status" className="warning">
          Saved scan status is unavailable. Select Refresh to try again.
        </p>
      ) : (
        <ScanStatus coverage={coverage.data} />
      )}
      <HeaderCard title="Folder contents">
        <nav className="folder-path" aria-label="Folder path">
          <Button variant="ghost" disabled={!folder} onClick={() => open("")}>
            All folders
          </Button>
          {parts.map((part, index) => (
            <span key={parts.slice(0, index + 1).join("/")}>
              <span aria-hidden="true">›</span>
              <Button
                variant="ghost"
                aria-current={index === parts.length - 1 ? "page" : undefined}
                disabled={index === parts.length - 1}
                onClick={() => open(parts.slice(0, index + 1).join("/"))}
              >
                {part}
              </Button>
            </span>
          ))}
        </nav>
        <Alert error={entries.error} />
        {Boolean(entries.error) && entries.data && (
          <p className="warning">
            Showing the last saved response for this folder. Select Refresh to try the read again.
            This list is not a current filesystem check.
          </p>
        )}
        {entries.loading && <LoadingState label="Reading folder…" />}
        <ul className="folder-list">
          {entries.data?.map((entry) => (
            <li className="list-row" key={entry.id}>
              <div>
                <span aria-hidden="true">{entry.kind === "directory" ? "📁" : "📄"} </span>
                {entry.kind === "directory" ? (
                  <Button variant="ghost" onClick={() => open(entry.relative_path)}>
                    {entryName(entry.relative_path)}
                  </Button>
                ) : entry.kind === "file" ? (
                  <a href={libraryLink(location.id, { view: "file", entry: entry.id })}>
                    {entryName(entry.relative_path)}
                  </a>
                ) : (
                  <span>{entryName(entry.relative_path)}</span>
                )}
              </div>
              <span className="muted">
                {entry.kind !== "file" && entry.kind !== "directory" && (
                  <Badge>
                    {entry.kind === "unsafe_link"
                      ? "Unsafe link"
                      : entry.kind === "other"
                        ? "Other"
                        : entry.kind}
                  </Badge>
                )}
                {entry.size === null ? "" : fileSize(entry.size)}
                {!entry.present && <Badge>Not present in last complete observation</Badge>}
              </span>
            </li>
          ))}
        </ul>
        {!entries.loading && !entries.error && entries.data?.length === 0 && (
          <Empty>
            No indexed entries in this folder. Incomplete coverage does not confirm that it is empty
            on disk.
          </Empty>
        )}
        {(pages.length > 1 || entries.data?.length === 50) && (
          <Pager
            busy={entries.loading || Boolean(entries.error)}
            previous={pages.length > 1 ? () => page(pages.slice(0, -1)) : undefined}
            next={
              entries.data?.length === 50
                ? () => page([...pages, entries.data?.at(-1)?.id ?? after])
                : undefined
            }
          />
        )}
      </HeaderCard>
    </>
  );
}
