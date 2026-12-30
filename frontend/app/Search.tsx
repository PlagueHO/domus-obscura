import { useEffect, useState } from "react";
import type { CatalogArtist } from "../src/generated/CatalogArtist";
import type { CatalogPage } from "../src/generated/CatalogPage";
import type { CatalogReleasePage } from "../src/generated/CatalogReleasePage";
import type { CatalogResult } from "../src/generated/CatalogResult";
import { ApiError, query, request } from "./api";
import { useMetadataResource, useResource } from "./hooks";
import { AlbumCard, ArtistCard, Icon, type IconName } from "./components/Media";
import { Shelf } from "./LibraryCards";
import { Alert, Button, Check, EmptyState, LoadingState, Notice } from "./components/ui";
import type { SearchScope } from "./MusicSearchScope";
import type { MusicSearchState } from "../src/generated/MusicSearchState";
import type { CatalogStatus } from "../src/generated/CatalogStatus";

function useSearchBackoff(error: unknown) {
  const backoff =
    error instanceof ApiError &&
    error.providerState === "backoff" &&
    error.retryAfterSeconds !== null;
  const [check, setCheck] = useState<{
    error: unknown;
    status?: CatalogStatus;
    failed?: boolean;
  }>();
  const current = check?.error === error ? check : undefined;

  useEffect(() => {
    if (!backoff || !(error instanceof ApiError) || error.retryAfterSeconds === null) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let reads = 0;
    const schedule = (seconds: number) => {
      timer = setTimeout(() => void poll(), Math.min(Math.max(seconds, 1), 30) * 1000);
    };
    const poll = async () => {
      try {
        const status = await request<CatalogStatus>("/api/discovery/status", {
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (++reads >= 30 && status.state !== "available" && status.state !== "paused") {
          setCheck({ error, failed: true });
        } else {
          setCheck({ error, status });
          if (status.state !== "available" && status.state !== "paused") {
            schedule(status.known_retry_after_seconds ?? 5);
          }
        }
      } catch {
        if (!controller.signal.aborted) setCheck({ error, failed: true });
      }
    };
    schedule(error.retryAfterSeconds);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [backoff, error]);

  const status = current?.status;
  const waiting = backoff && !current?.failed && status?.state !== "available";
  return { backoff, status, failed: current?.failed, waiting };
}

function SearchError({
  error,
  wait,
}: {
  error: unknown;
  wait: ReturnType<typeof useSearchBackoff>;
}) {
  const disabled =
    error instanceof ApiError &&
    error.status === 409 &&
    (error.message === "MusicBrainz is disabled in Music Search settings." ||
      error.message === "provider is disabled for the requested service");
  if (wait.backoff && error instanceof ApiError) {
    const seconds = wait.status?.known_retry_after_seconds ?? error.retryAfterSeconds;
    return (
      <Notice title="MusicBrainz search is waiting" message={error.message}>
        {wait.failed
          ? "Could not check the wait. Try the search again later."
          : wait.status?.state === "available"
            ? "The wait has ended. Try the search again. MusicBrainz may still be unavailable."
            : wait.status?.state === "paused"
              ? "Provider requests are paused. Review the service before resuming."
              : wait.status?.state === "active"
                ? "A provider request is active. Its completion time is unknown."
                : `New MusicBrainz requests must wait at least ${seconds} ${seconds === 1 ? "second" : "seconds"} from the last check. Saved results can still appear.`}
      </Notice>
    );
  }
  return disabled ? (
    <EmptyState
      title="Music search is disabled"
      action={<a href="#/settings?section=music_search">Open Music Search settings</a>}
    >
      Enable MusicBrainz to search for artists and albums.
    </EmptyState>
  ) : (
    <Alert error={error} />
  );
}

export function nextArtistOffset(page: CatalogPage<CatalogArtist>): number | null {
  const next = page.offset + page.items.length;
  return page.items.length > 0 && next < page.count ? next : null;
}

function SearchAlbums({ term }: { term: string }) {
  const [pages, setPages] = useState([0]);
  const offset = pages.at(-1) ?? 0;
  const [expanded, setExpanded] = useState(false);
  const albums = useMetadataResource(async (signal) => {
    return request<CatalogResult<CatalogReleasePage>>(
      `/api/discovery/releases?${query({
        query: term,
        offset,
        limit: 12,
        include_singles: expanded,
        include_live: expanded,
        include_compilations: expanded,
        include_unofficial: expanded,
      })}`,
      { signal },
    );
  }, `${term}:${offset}:${expanded}`);
  const wait = useSearchBackoff(albums.error);
  const page = albums.data?.data;
  const next = page?.next_offset;
  return (
    <Shelf
      title="Albums and exact editions"
      icon="music"
      wrap
      action={
        <ShelfControls
          again="Search albums again"
          onAgain={albums.refresh}
          againDisabled={albums.loading || wait.waiting}
          busy={albums.loading}
          previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
          next={next !== null && next !== undefined ? () => setPages([...pages, next]) : undefined}
        />
      }
    >
      <div className="search-options">
        <Check
          checked={expanded}
          onChange={(value) => {
            setExpanded(value);
            setPages([0]);
          }}
        >
          Include singles, live, compilations and unofficial editions
        </Check>
        {albums.data && (
          <p className="muted">
            {albums.data.cached ? "Cached provider result" : "Provider result"} · {page?.count}{" "}
            provider rows
          </p>
        )}
      </div>
      <SearchError error={albums.error} wait={wait} />
      {albums.loading && <LoadingState label="Searching albums on MusicBrainz…" />}
      <div className="media-grid">
        {page?.items.map((release) => (
          <AlbumCard key={release.id} release={release} />
        ))}
      </div>
      {page?.items.length === 0 && (
        <EmptyState title="No albums on this page">
          A filtered page can still have a next page.
        </EmptyState>
      )}
    </Shelf>
  );
}

function SearchHero({ term }: { term: string }) {
  return (
    <header className="search-term tone-violet">
      <span className="shelf-icon">
        <Icon name="search" />
      </span>
      <h1>{term}</h1>
    </header>
  );
}

/** Round icon controls in a result shelf header: page arrows and search again. */
function ShelfControls({
  again,
  onAgain,
  againDisabled,
  busy,
  previous,
  next,
}: {
  again: string;
  onAgain: () => void;
  againDisabled: boolean;
  busy: boolean;
  previous: (() => void) | undefined;
  next: (() => void) | undefined;
}) {
  const controls: [string, IconName, (() => void) | undefined, boolean][] = [
    [again, "refresh", onAgain, againDisabled],
  ];
  if (previous || next)
    controls.push(
      ["Previous page", "back", previous, busy || !previous],
      ["Next page", "forward", next, busy || !next],
    );
  return controls.map(([label, icon, onClick, disabled]) => (
    <Button
      key={label}
      variant="secondary"
      className="round-action"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
    >
      <Icon name={icon} />
    </Button>
  ));
}

function SearchArtists({ term }: { term: string }) {
  const [pages, setPages] = useState([0]);
  const offset = pages.at(-1) ?? 0;
  const artists = useMetadataResource(
    (signal) =>
      request<CatalogResult<CatalogPage<CatalogArtist>>>(
        `/api/discovery/artists?${query({ query: term, offset, limit: 6 })}`,
        { signal },
      ),
    `${term}:${offset}`,
  );
  const wait = useSearchBackoff(artists.error);
  const page = artists.data?.data;
  const next = page ? nextArtistOffset(page) : null;
  return (
    <Shelf
      title="Artists"
      icon="account"
      tone="coral"
      wrap
      action={
        <ShelfControls
          again="Search artists again"
          onAgain={artists.refresh}
          againDisabled={artists.loading || wait.waiting}
          busy={artists.loading}
          previous={pages.length > 1 ? () => setPages(pages.slice(0, -1)) : undefined}
          next={next !== null ? () => setPages([...pages, next]) : undefined}
        />
      }
    >
      <SearchError error={artists.error} wait={wait} />
      {artists.loading && <LoadingState label="Searching artists on MusicBrainz…" />}
      {artists.data && (
        <p className="muted">
          {artists.data.cached ? "Cached provider result" : "Provider result"} · {page?.count}{" "}
          provider rows
        </p>
      )}
      <div className="media-grid">
        {page?.items.map((artist) => (
          <ArtistCard key={artist.id} artist={artist} />
        ))}
      </div>
      {page?.items.length === 0 && <EmptyState title="No artists on this page" />}
    </Shelf>
  );
}

type OnlineScope = Exclude<SearchScope, "library">;

export function Search({ term, scope = "artist" }: { term: string; scope?: OnlineScope }) {
  if (!term.trim()) return <EmptyState title="Enter an artist or album in the search field" />;
  return (
    <>
      <SearchHero term={term} />
      <SearchAvailability key={`${scope}:${term}`} term={term} scope={scope} />
    </>
  );
}

function SearchAvailability({ term, scope }: { term: string; scope: OnlineScope }) {
  const settings = useResource(
    (signal) => request<MusicSearchState>("/api/system/music-search", { signal }),
    "music-search-availability",
  );
  useEffect(() => {
    window.addEventListener("domus-music-search-changed", settings.refresh);
    return () => window.removeEventListener("domus-music-search-changed", settings.refresh);
  }, [settings.refresh]);
  if (settings.loading) return <LoadingState label="Checking music search settings…" />;
  if (settings.error) {
    return (
      <>
        <Alert error={settings.error} />
        <Button variant="secondary" onClick={settings.refresh}>
          Retry music search settings
        </Button>
      </>
    );
  }
  if (!settings.data?.enabled || !settings.data.discovery_enabled) {
    return (
      <EmptyState
        title="Music search is disabled"
        action={<a href="#/settings?section=music_search">Open Music Search settings</a>}
      >
        {settings.data?.discovery_enabled
          ? "Enable MusicBrainz to search for artists and albums."
          : "MusicBrainz discovery is disabled in the host configuration."}
      </EmptyState>
    );
  }
  return scope === "album" ? <SearchAlbums term={term} /> : <SearchArtists term={term} />;
}
