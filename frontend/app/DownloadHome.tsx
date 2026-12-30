import { useState } from "react";
import type { JobSummary } from "../src/generated/JobSummary";
import type { LibrarySummary } from "../src/generated/LibrarySummary";
import { request } from "./api";
import { useResource } from "./hooks";
import { Alert, Card, LoadingState, MusicSearchCard } from "./components/ui";
import { HomeQueue } from "./components/Media";
import { ArtistCard, DoorCard, Shelf, coverUrl, libraryLink, toneFor } from "./LibraryCards";
import {
  MusicSearchScope,
  musicSearchLink,
  type MusicQuery,
  type SearchScope,
} from "./MusicSearchScope";

export function FindMusicHero({
  onSearch,
  covers = [],
}: {
  onSearch: (term: string, scope: SearchScope) => void;
  covers?: string[];
}) {
  const [term, setTerm] = useState("");
  const [scope, setScope] = useState<SearchScope>("artist");
  return (
    <MusicSearchCard
      title="Find music to download"
      subtitle="Search online services for an artist, album or edition."
      covers={covers}
      searchLabel="Find music"
      fieldLabel="Artist, album or edition to download"
      placeholder={scope === "album" ? "Album or edition title" : "Artist name"}
      value={term}
      maxLength={256}
      required
      onChange={setTerm}
      scopeControl={<MusicSearchScope value={scope} onChange={setScope} onlineOnly />}
      onSearch={(value) => onSearch(value, scope)}
    />
  );
}

export function DownloadHome({
  location,
  setupIncomplete,
  jobs,
  recent,
  onSearch,
  onChanged,
}: {
  /** The primary library, once it is configured. */
  location: number | undefined;
  setupIncomplete: boolean;
  jobs: { data: JobSummary[] | undefined; error: unknown; loading: boolean };
  recent: MusicQuery[];
  onSearch: (term: string, scope: SearchScope) => void;
  onChanged: () => void;
}) {
  const summary = useResource(
    (signal) =>
      location === undefined
        ? Promise.resolve(undefined)
        : request<LibrarySummary>(`/api/locations/${location}/library/summary`, { signal }),
    String(location),
  );
  const covers =
    location === undefined
      ? []
      : (summary.data?.recent_albums ?? [])
          .flatMap((album) => (album.cover === null ? [] : [coverUrl(location, album.cover)]))
          .slice(0, 4);
  return (
    <>
      <FindMusicHero onSearch={onSearch} covers={covers} />
      {setupIncomplete && (
        <Card title="Local setup is incomplete">
          <p>
            Complete the setup wizard to select a primary library and save shared output policy.
          </p>
          <a href="#/settings">Open System Settings</a>
        </Card>
      )}
      <Alert error={jobs.error} />
      {jobs.loading && !jobs.data ? (
        <LoadingState label="Reading the saved queue…" />
      ) : jobs.data?.length ? (
        <HomeQueue
          jobs={jobs.data}
          onChanged={onChanged}
          disabled={jobs.loading || Boolean(jobs.error)}
        />
      ) : null}
      {recent.length > 0 && (
        <Shelf title="Recent searches" icon="search" wrap>
          <div className="shelf-body search-cards">
            {recent.map((item) => (
              <DoorCard
                key={musicSearchLink(item)}
                href={musicSearchLink(item)}
                icon="search"
                tone={toneFor(item.term)}
                title={item.term}
                hint={item.scope === "album" ? "Search albums again" : "Search artists again"}
              />
            ))}
          </div>
        </Shelf>
      )}
      <Alert error={summary.error} />
      {location !== undefined && Boolean(summary.data?.recent_artists.length) && (
        <Shelf
          title="Find more from your artists"
          icon="account"
          tone="coral"
          look="spotlight"
          action={<a href={libraryLink(location, { view: "artists" })}>All artists</a>}
        >
          {summary.data!.recent_artists.map((artist) => (
            <ArtistCard
              key={artist.id}
              location={location}
              artist={artist}
              href={musicSearchLink({ scope: "artist", term: artist.name })}
            />
          ))}
        </Shelf>
      )}
    </>
  );
}
