import type { Location } from "../src/generated/Location";
import type { LibraryMatchQuery } from "../src/generated/LibraryMatchQuery";
import type { LibraryMatches } from "../src/generated/LibraryMatches";
import { request } from "./api";
import { useResource } from "./hooks";
import { Alert, Button } from "./components/ui";
import { ScanStatus, libraryLink } from "./LibraryBrowse";
import { Icon } from "./components/Media";

export function LocalMatches({
  locations,
  query,
}: {
  locations: Location[];
  query: LibraryMatchQuery;
}) {
  // A backup is an exact copy of the primary library, so only the primary library is searched.
  const location = locations.find((item) => item.kind === "main");
  if (!location) return null;
  return <MatchResults location={location.id} query={query} />;
}

function MatchResults({ location, query }: { location: number; query: LibraryMatchQuery }) {
  const result = useResource(
    (signal) =>
      request<LibraryMatches>(`/api/locations/${location}/library/matches`, {
        body: [query],
        signal,
      }),
    `${location}:${JSON.stringify(query)}`,
  );
  const match = result.data?.matches[0];
  return (
    <section className="review-section" aria-label="Possible local matches">
      <div className="matches-heading">
        <h2>Possible local matches</h2>
        <Button
          variant="secondary"
          className="round-action"
          aria-label="Reload local matches"
          title="Reload local matches"
          disabled={result.loading}
          onClick={result.refresh}
        >
          <Icon name="refresh" />
        </Button>
      </div>
      <p className="muted">
        Saved artist and album tags only. These matches do not confirm an exact edition or approve a
        download.
      </p>
      <Alert error={result.error} />
      {result.loading && <p role="status">Reading indexed matches…</p>}
      {Boolean(result.error) && (
        <p className="warning">
          Local match information is unavailable or stale. This does not confirm absence.
        </p>
      )}
      {result.data && (
        <>
          <ScanStatus coverage={result.data.coverage} />
          {match?.query_index === 0 && (
            <div className="list-row">
              <div>
                <strong>
                  {query.artist}
                  {query.album ? ` · ${query.album}` : ""}
                </strong>
                {query.album &&
                  (match.albums.length ? (
                    match.albums.map((album) => (
                      <p key={album.id}>
                        <a href={libraryLink(location, { view: "albums", album: album.id })}>
                          Possible tag match · {album.folder || "Root folder"}
                        </a>
                      </p>
                    ))
                  ) : (
                    <p>No indexed album match in your library.</p>
                  ))}
                {match.artist_id ? (
                  <p>
                    <a href={libraryLink(location, { view: "albums", artist: match.artist_id })}>
                      {query.album
                        ? "Browse all indexed artist albums"
                        : "Possible artist tag match"}
                    </a>
                  </p>
                ) : (
                  !query.album && <p>No indexed artist match in your library.</p>
                )}
              </div>
            </div>
          )}
          <p className="muted">
            Up to 50 folder matches per album. Open the indexed artist to browse all saved albums.
          </p>
        </>
      )}
    </section>
  );
}
