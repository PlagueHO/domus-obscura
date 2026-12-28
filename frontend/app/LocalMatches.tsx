import type { Location } from "../src/generated/Location";
import type { LibraryMatchQuery } from "../src/generated/LibraryMatchQuery";
import type { LibraryMatches } from "../src/generated/LibraryMatches";
import { request } from "./api";
import { useResource } from "./hooks";
import { Alert, Button } from "./components/ui";
import { ScanStatus, libraryLink } from "./LibraryBrowse";

export function LocalMatches({
  locations,
  queries,
}: {
  locations: Location[];
  queries: LibraryMatchQuery[];
}) {
  // A backup is an exact copy of the primary library, so only the primary library is searched.
  const location = locations.find((item) => item.kind === "main");
  if (!location || !queries.length) return null;
  const key = `${location.id}:${JSON.stringify(queries)}`;
  return <MatchResults key={key} location={location.id} queries={queries} />;
}

function MatchResults({ location, queries }: { location: number; queries: LibraryMatchQuery[] }) {
  const result = useResource(
    (signal) =>
      request<LibraryMatches>(`/api/locations/${location}/library/matches`, {
        body: queries,
        signal,
      }),
    `${location}:${JSON.stringify(queries)}`,
  );
  return (
    <section className="review-section" aria-label="Possible local matches">
      <h2>Possible local matches</h2>
      <p className="muted">
        Saved artist and album tags only. These matches do not confirm an exact edition or approve a
        download.
      </p>
      <div className="actions">
        <Button variant="secondary" disabled={result.loading} onClick={result.refresh}>
          Reload local matches
        </Button>
      </div>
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
          {result.data.matches.map((match) => {
            const query = queries[match.query_index];
            return (
              <div className="list-row" key={match.query_index}>
                <div>
                  <strong>
                    {query?.artist}
                    {query?.album ? ` · ${query.album}` : ""}
                  </strong>
                  {query?.album ? (
                    match.albums.length ? (
                      match.albums.map((album) => (
                        <p key={album.id}>
                          <a href={libraryLink(location, { view: "albums", album: album.id })}>
                            Possible tag match · {album.folder || "Root folder"}
                          </a>
                        </p>
                      ))
                    ) : (
                      <p>No indexed album match in your library.</p>
                    )
                  ) : match.artist_id ? (
                    <p>
                      <a href={libraryLink(location, { view: "albums", artist: match.artist_id })}>
                        Possible artist tag match
                      </a>
                    </p>
                  ) : (
                    <p>No indexed artist match in your library.</p>
                  )}
                  {query?.album && match.artist_id && (
                    <p>
                      <a href={libraryLink(location, { view: "albums", artist: match.artist_id })}>
                        Browse all indexed artist albums
                      </a>
                    </p>
                  )}
                </div>
              </div>
            );
          })}
          <p className="muted">
            Up to 50 folder matches per album. Open the indexed artist to browse all saved albums.
          </p>
        </>
      )}
    </section>
  );
}
